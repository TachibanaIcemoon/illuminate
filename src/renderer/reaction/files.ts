import { z } from "zod";
import { reagent, type ExperimentBatch, type Peak, type QuantitationInput, type Reagent } from "../../shared/reaction/schema";
import { crc32, decodeText } from "../scientific/archive";
import { parseCSV, readXlsxRows } from "../scientific/parsers";
import { findPeaks, integrate } from "../spectroscopy/processing";
import { defaultSettings } from "../spectroscopy/types";

export type Cells = (string | number | undefined)[][];
export const encoder = new TextEncoder();
const header = (value: unknown) => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");

export function delimitedRows(text: string, allowWhitespace = false): string[][] {
  const content = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!content) throw new Error("文件或表格为空。");
  const first = content.split("\n", 1)[0];
  const delimiter = ["\t", ",", ";"].find((candidate) => first.includes(candidate));
  if (delimiter) return parseCSV(content, delimiter);
  if (allowWhitespace) return content.split("\n").filter((line) => line.trim()).map((line) => line.trim().split(/\s+/));
  throw new Error("需要逗号、分号或制表符分隔的表格。");
}

export function optionalNumber(value: unknown): number | undefined {
  const str = String(value ?? "").trim();
  if (!str) return undefined;
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(str) || !Number.isFinite(Number(str)))
    throw new Error("无法识别数值：" + str.slice(0, 80));
  return Number(str);
}

function text(value: unknown): string | undefined {
  return String(value ?? "").trim() || undefined;
}

function fromReagentRows(rows: unknown[][]): Reagent[] {
  const [columns, ...values] = rows.filter((row) => row.some((value) => text(value)));
  const indices = (columns ?? []).map(header);
  if (!["code", "name", "category"].every((key) => indices.includes(key))) {
    throw new Error("试剂表需要 code、name、category 列。");
  }
  if (new Set(indices.filter(Boolean)).size !== indices.filter(Boolean).length) throw new Error("试剂表的列名重复。");
  return values.map((row, index) => {
    const get = (key: string) => row[indices.indexOf(header(key))];
    try {
      const v = (key: string) => optionalNumber(get(key));
      const inventoryValue = v("inventoryValue");
      const chargeValue = v("chargeValue");
      const availability = text(get("available"))?.toLowerCase();
      if (availability && !["true", "false", "1", "0", "yes", "no"].includes(availability))
        throw new Error("available 应为 true 或 false");
      if ((inventoryValue === undefined) !== (text(get("inventoryUnit")) === undefined) ||
        (chargeValue === undefined) !== (text(get("chargeBasis")) === undefined))
        throw new Error("用量及库存的数值与单位需成对填写");
      const input = {
        code: text(get("code")), name: text(get("name")), category: text(get("category")),
        formula: text(get("formula")), molarMass: v("molarMass"), cas: text(get("cas")),
        stockMolL: v("stockMolL"), densityGmL: v("densityGmL"),
        inventory: inventoryValue === undefined ? undefined : {
          value: inventoryValue, unit: text(get("inventoryUnit")), location: text(get("location")),
        },
        charge: chargeValue === undefined ? undefined : { value: chargeValue, basis: text(get("chargeBasis")) },
        available: availability === undefined || !["false", "0", "no"].includes(availability),
        notes: text(get("notes")) ?? "",
      };
      const rowResult = reagent.safeParse(input);
      if (!rowResult.success) throw new Error(rowResult.error.issues[0].path.join(".") + " 无效");
      return rowResult.data;
    } catch (error) {
      throw new Error("试剂表第 " + (index + 2) + " 行：" + (error as Error).message);
    }
  });
}

export async function importReagents(blob: Blob, filename: string): Promise<Reagent[]> {
  if (blob.size > 8 * 1024 * 1024) throw new Error("试剂文件超过 8 MB。");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let reagents: Reagent[];
  if (/\.xlsx$/i.test(filename)) {
    const sheets = await readXlsxRows(bytes);
    const reagentSheets = sheets.filter(({ rows }) => {
      const columns = rows.find((row) => row.some((value) => text(value)))?.map(header) ?? [];
      return ["code", "name", "category"].every((key) => columns.includes(key));
    });
    if (!reagentSheets.length) throw new Error("没有找到含 code、name、category 列的工作表。");
    reagents = reagentSheets.flatMap(({ rows }) => fromReagentRows(rows));
  } else if (/\.json$/i.test(filename)) {
    const value: unknown = JSON.parse(decodeText(bytes).replace(/^\uFEFF/, ""));
    const data = z.union([z.array(reagent).max(2_000), z.strictObject({ reagents: z.array(reagent).max(2_000) })]).parse(value);
    reagents = Array.isArray(data) ? data : data.reagents;
  } else if (/\.csv$/i.test(filename)) {
    reagents = fromReagentRows(delimitedRows(decodeText(bytes)));
  } else {
    throw new Error("试剂导入支持 XLSX、CSV 或 JSON。");
  }
  if (!reagents.length || reagents.length > 2_000) throw new Error("文件须包含 1–2,000 条试剂。");
  if (new Set(reagents.map((item) => item.code)).size !== reagents.length) throw new Error("导入文件内含有重复试剂编号。");
  return reagents;
}

export const reagentColumns = [
  "code", "name", "category", "formula", "molarMass", "cas", "stockMolL", "densityGmL",
  "inventoryValue", "inventoryUnit", "location", "chargeValue", "chargeBasis", "available", "notes",
];

function csvCell(cell: Cells[number][number]): string {
  const raw = String(cell ?? "");
  const safe = typeof cell === "string" && /^\s*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return /[,"\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

export function csvBytes(rows: Cells): Uint8Array {
  return encoder.encode("\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n");
}

function zipStored(files: Readonly<Record<string, string>>): Uint8Array {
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

function xmlText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function excelColumn(index: number): string {
  let name = "";
  for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + (i - 1) % 26) + name;
  return name;
}

export function xlsxBytes(rows: Cells): Uint8Array {
  const x = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const p = "http://schemas.openxmlformats.org/package/2006/relationships";
  const t = "http://schemas.openxmlformats.org/package/2006/content-types";
  const prefix = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const sheet = rows.map((row, i) => {
    const cells = row.map((item, j) => {
      const address = excelColumn(j) + (i + 1);
      if (item === undefined) return "";
      return typeof item === "number"
        ? '<c r="' + address + '"><v>' + item + '</v></c>'
        : '<c r="' + address + '" t="inlineStr"><is><t xml:space="preserve">' + xmlText(item) + '</t></is></c>';
    }).join("");
    return '<row r="' + (i + 1) + '">' + cells + "</row>";
  }).join("");
  return zipStored({
    "[Content_Types].xml": prefix + '<Types xmlns="' + t + '"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels": prefix + '<Relationships xmlns="' + p + '"><Relationship Id="rId1" Type="' + r + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": prefix + '<workbook xmlns="' + x + '" xmlns:r="' + r + '"><sheets><sheet name="Experiments" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": prefix + '<Relationships xmlns="' + p + '"><Relationship Id="rId1" Type="' + r + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": prefix + '<worksheet xmlns="' + x + '"><sheetData>' + sheet + '</sheetData></worksheet>',
  });
}

export function batchTable(batch: ExperimentBatch): Cells {
  const factors = Object.keys(batch.conditions[0].values);
  const fields = ["massMg", "amountMmol", "volumeMl", "concentrationMolL", "equivalents"] as const;
  return [
    ["batch", "mode", "experiment", "position", "replicate", ...factors, "liquidVolumeMl", "reagent", ...fields, "issues", "protocol"],
    ...batch.conditions.flatMap((condition) => {
      const base = [batch.request.name, batch.request.mode, condition.number, condition.position, condition.replicate,
        ...factors.map((key) => condition.values[key]), condition.volumeMl];
      const tail = [condition.issues.join("、"), batch.request.protocol];
      return condition.charges.length
        ? condition.charges.map((charge) => [...base, charge.code, ...fields.map((key) => charge[key]), ...tail])
        : [[...base, ...Array(fields.length + 1).fill(undefined), ...tail]];
    }),
  ];
}

function numericTable(input: string, aliases: string[][], maximum: number, minimum = aliases.length): number[][] {
  const lines = delimitedRows(input, true).filter((row) => row.some((item) => item.trim()));
  const columns = lines[0].map(header);
  const hasHeading = lines[0].some((value) => /[A-DF-Za-df-z]/.test(value));
  const indices = hasHeading ? aliases.map((options) => columns.findIndex((name) => options.includes(name)))
    : aliases.map((_fields, i) => i);
  if (indices.slice(0, minimum).some((i) => i < 0)) throw new Error("未识别列名，请使用模板或无表头的对应数值列。");
  const values = lines.slice(hasHeading ? 1 : 0);
  if (!values.length || values.length > maximum) throw new Error("表格行数不符合要求。");
  return values.map((row, i) => indices.map((index, j) => {
    const value = optionalNumber(row[index]);
    if (value === undefined && j < minimum) throw new Error("第 " + (i + 1) + " 条记录缺少数值。");
    return value ?? NaN;
  }));
}

export function parsePeaks(text: string): Peak[] {
  return numericTable(text, [
    ["retentiontimemin", "retentiontime", "retentionmin", "rt", "time", "timemin"], ["area", "peakarea"], ["height", "peakheight"],
  ], 1_000, 2).map(([retentionMin, area, height]) => ({ retentionMin, area, height: Number.isNaN(height) ? undefined : height }));
}

export function parseCalibrationRows(text: string, internal: boolean) {
  return numericTable(text, [
    ["concentrationmm", "concentration"], ["area", "peakarea"], ["internalconcentrationmm", "isconcentration"],
    ["internalarea", "isarea"],
  ], 200, internal ? 4 : 2).map(([concentrationMm, area, internalConcentrationMm, internalArea]) => ({
    concentrationMm, area, internalConcentrationMm: internal ? internalConcentrationMm : undefined, internalArea: internal ? internalArea : undefined,
  }));
}

export function parseSignal(text: string): { x: number; y: number }[] {
  const points = numericTable(text, [["timemin", "time", "retentiontimemin", "rt"], ["signal", "intensity", "absorbance", "response"]], 50_000)
    .map(([x, y]) => ({ x, y }));
  if (points.length < 3 || points.some((p, i) => p.x < 0 || (i > 0 && p.x <= points[i - 1].x)))
    throw new Error("色谱需要至少三个时间升序采样点，时间单位为 min。");
  return points;
}

export function integrateChromatogram(
  points: { x: number; y: number }[], settings: NonNullable<QuantitationInput["raw"]["integration"]>,
): Peak[] {
  const x = points.map((p) => p.x), y = points.map((p) => p.y);
  const range = Math.max(...y) - Math.min(...y);
  if (!(range > 0)) return [];
  const peaks = findPeaks(x, y, {
    ...defaultSettings(), peakThreshold: settings.minProminence / range, peakDistance: settings.minDistanceMin, peakLimit: 200,
  }).filter((p) => p.y >= settings.minHeight);
  if (!peaks.length) return [];
  const indexes = new Map(x.map((value, i) => [value, i]));
  const centers = peaks.map((peak) => indexes.get(peak.x)!);
  const minimum = (from: number, to: number) => {
    let index = from;
    for (let i = from + 1; i <= to; i++) if (y[i] < y[index]) index = i;
    return index;
  };
  const cuts = [minimum(0, centers[0]), ...centers.slice(1).map((center, i) => minimum(centers[i], center)),
    minimum(centers.at(-1)!, x.length - 1)];
  return peaks.flatMap((peak, i) => {
    const first = cuts[i], last = cuts[i + 1];
    if (last <= first) return [];
    const start = x[first], end = x[last];
    const grid = x.slice(first, last + 1);
    const corrected = grid.map((point, j) => Math.max(0, y[first + j] - y[first] - (y[last] - y[first]) * (point - start) / (end - start)));
    return [{ retentionMin: peak.x, height: peak.y, area: integrate(grid, corrected, start, end), integrationMin: [start, end] as [number, number] }];
  });
}
