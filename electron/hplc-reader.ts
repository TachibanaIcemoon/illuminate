import { getDocument, type PDFDocumentLoadingTask, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import * as XLSX from "xlsx";
import { randomUUID } from "node:crypto";
import { extname, basename } from "node:path";
import { DocumentOcrService } from "./document-ocr.js";
import { fitExternalCalibration } from "../src/shared/hplc/analysis.js";
import { findHplcStatisticsTemplate } from "../src/shared/hplc/statistics-template.js";
import { hplcNumber, parseChemStation, type ReportSource, type SourceTextPage } from "../src/shared/hplc/chemstation.js";
import { normalizeOcrCompound, photoreactionAnalyteKey } from "../src/shared/hplc/photoreaction-presets.js";
import { compoundKey, type CalibrationPoint, type HplcCurve, type HplcPeak, type HplcReference,
  type HplcReport, type HplcFormat } from "../src/shared/hplc/types.js";

export interface ReadHplcFile {
  format: HplcFormat;
  reports: HplcReport[];
  curves: HplcCurve[];
  references: HplcReference[];
  issues: string[];
  ocr: boolean;
}

type TextItem = Extract<Awaited<ReturnType<PDFPageProxy["getTextContent"]>>["items"][number], { str: string }>;

const rowText = (items: TextItem[]) => {
  const rows: { y: number; columns: { x: number; text: string }[] }[] = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const [x, y] = item.transform.slice(4, 6) as [number, number];
    let row = rows.find((row) => Math.abs(row.y - y) < 2.5);
    if (!row) { row = { y, columns: [] }; rows.push(row); }
    row.columns.push({ x, text: item.str.trim() });
  }
  return rows.sort((a, b) => b.y - a.y).map(({ columns }) =>
    columns.sort((a, b) => a.x - b.x).map(({ text }) => text).join(" "));
};

export async function pdfHplcText(bytes: Uint8Array): Promise<SourceTextPage[]> {
  let loading: PDFDocumentLoadingTask | undefined;
  try {
    loading = getDocument({ data: Uint8Array.from(bytes), stopAtErrors: true, useWorkerFetch: false, useSystemFonts: true });
    const pdf = await new Promise<Awaited<PDFDocumentLoadingTask["promise"]>>((resolve, reject) => {
      loading!.onPassword = () => reject(new Error("PDF 已加密，请导入解锁后的另存副本。"));
      void loading!.promise.then(resolve, reject);
    });
    if (pdf.numPages > 120) throw new Error("单份 HPLC PDF 超过 120 页，请拆分后导入。");
    const pages: SourceTextPage[] = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      const handle = await pdf.getPage(page);
      const contents = await handle.getTextContent();
      pages.push({ page, lines: rowText(contents.items.filter((item): item is TextItem => "str" in item)) });
      handle.cleanup();
    }
    return pages;
  } finally {
    await loading?.destroy().catch(() => undefined);
  }
}

const key = (value: unknown) => String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}%]/gu, "");
const field = (value: unknown) => String(value ?? "").trim();
const sourceRef = (source: ReportSource, name: string, preview: string): HplcReference =>
  ({ fileID: source.fileID, source: source.path, name, preview: preview.slice(0, 24_000) });

function calibrationCurves(
  rows: { compound: string; concentrationMgMl: number; area: number; retentionMin?: number }[],
  source: ReportSource, label: string, pending: boolean,
): HplcCurve[] {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const name = compoundKey(row.compound);
    const group = groups.get(name) ?? [];
    group.push(row);
    groups.set(name, group);
  }
  return [...groups.values()].map((group, index) => {
    const points: CalibrationPoint[] = group.map(({ concentrationMgMl, area }) => ({ concentrationMgMl, area }));
    const curve: HplcCurve = {
      id: source.fileID + "-table-" + label + "-" + (index + 1), fileID: source.fileID,
      source: source.path + (label ? " · " + label : ""), compound: group[0].compound, method: "fitted",
      retentionMin: group.find((item) => item.retentionMin !== undefined)?.retentionMin, points,
      review: pending ? "pending" : "reviewed",
    };
    try { return { ...curve, ...fitExternalCalibration(points) }; }
    catch { return { ...curve, review: "pending" }; }
  });
}

function tableData(
  rows: unknown[][], source: ReportSource, sheet: string, pending = false,
): { reports: HplcReport[]; curves: HplcCurve[]; issues: string[] } {
  const areaHeader = /^(?:peak)?area(?:maus|mau|counts)?$|^(?:峰)?面积(?:maus|mau)?$/i;
  const concentrationHeader = /^(?:concentrationmgml|amountmgml|amtmgml|concentration|浓度mgml|浓度)$/;
  const rtHeader = /^(?:rt|min|rtmin|ret(?:ention)?time(?:min)?|保留时间(?:min)?|保留时间分钟)$/;
  const compoundHeader = /^(?:compound(?:name)?|analyte|name|化合物(?:名称)?|物质(?:名称)?|组分)$/;
  const idx = rows.findIndex((row) => row.some((value) => areaHeader.test(key(value))) &&
    row.some((value) => rtHeader.test(key(value)) || concentrationHeader.test(key(value))));
  if (idx < 0) return { reports: [], curves: [], issues: [] };
  const header = rows[idx].map(key);
  const column = (pattern: RegExp) => header.findIndex((value) => pattern.test(value));
  const areaCol = column(areaHeader), rtCol = column(rtHeader), concentrationCol = column(concentrationHeader);
  const compoundCol = column(compoundHeader), sampleCol = column(/^(?:sample|samplename|sampleid|样品(?:名称|编号)?|编号)$/);
  const calibrationColumn = column(/^(?:lvl|level|calibrationlevel|校准级别|标准点)$/);
  const calibrationTable = concentrationCol >= 0 && /mgml$/.test(header[concentrationCol]) && sampleCol < 0 &&
    compoundCol >= 0 && (rtCol < 0 || calibrationColumn >= 0);
  const cal: Parameters<typeof calibrationCurves>[0] = [];
  const bySample = new Map<string, HplcPeak[]>();
  let compound = "", rejected = 0;
  for (const row of rows.slice(idx + 1)) {
    if (!row.some((value) => field(value))) continue;
    const area = hplcNumber(row[areaCol]), rt = hplcNumber(row[rtCol]), conc = hplcNumber(row[concentrationCol]);
    const name = field(row[compoundCol]);
    if (name) compound = name;
    if (area === undefined) { rejected++; continue; }
    if (calibrationTable && compound) {
      if (conc === undefined || conc < 0 || area < 0) { rejected++; continue; }
      cal.push({ compound, concentrationMgMl: conc, area, retentionMin: rt });
      continue;
    }
    if (rt === undefined || rt < 0) { rejected++; continue; }
    const sample = field(row[sampleCol]), peaks = bySample.get(sample) ?? [];
    peaks.push({
      id: "peak-" + (peaks.length + 1), number: peaks.length + 1, retentionMin: rt, area, compound: name || undefined,
      ...(conc !== undefined && /mgml$/.test(header[concentrationCol]) ?
        { reportedAmount: conc, reportedAmountUnit: "mg/mL", amountMgMl: conc } : {}),
    });
    bySample.set(sample, peaks);
  }
  const reports: HplcReport[] = [...bySample.entries()].map(([sample, peaks], index) => ({
    id: source.fileID + "-" + sheet + "-" + (index + 1), ...source, format: "peak-table",
    sampleName: sample || undefined, peaks, mismatched: false,
  }));
  return { reports, curves: calibrationCurves(cal, source, sheet, pending),
    issues: rejected ? [`${sheet || "数据表"}有 ${rejected} 行缺少可用数值。`] : [] };
}

function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("gb18030", { fatal: true }).decode(bytes); }
}

function readWorkbook(bytes: Uint8Array, source: ReportSource, csv: boolean): ReadHplcFile {
  const opts = { raw: true, dense: true, sheetRows: 20_001, bookVBA: false };
  const book = csv ? XLSX.read(decodeCsv(bytes), { ...opts, type: "string" }) : XLSX.read(bytes, { ...opts, type: "array" });
  if (book.SheetNames.length > 128) throw new Error("工作簿超过 128 个工作表。");
  const reports: HplcReport[] = [], curves: HplcCurve[] = [], references: HplcReference[] = [], issues: string[] = [];
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, blankrows: false });
    if (rows.length > 20_000 || (sheet["!fullref"] && XLSX.utils.decode_range(sheet["!fullref"]).e.r >= 20_000)) {
      issues.push(`${name} 超过 20,000 行，请按段导出后再读取。`);
      continue;
    }
    const reference = sourceRef(source, name, rows.slice(0, 30).map((row) => row.map(field).join("\t")).join("\n"));
    if (findHplcStatisticsTemplate([reference])) {
      references.push(reference);
      continue;
    }
    const result = tableData(rows, source, name);
    reports.push(...result.reports);
    curves.push(...result.curves);
    issues.push(...result.issues);
    if (!result.reports.length && !result.curves.length && rows.length) {
      references.push(reference);
    }
  }
  return { format: reports.length ? "peak-table" : curves.length ? "calibration" : "spreadsheet",
    reports, curves, references, issues, ocr: false };
}

function ocrTable(pages: SourceTextPage[], source: ReportSource): HplcCurve[] {
  const rows: Parameters<typeof calibrationCurves>[0] = [];
  const number = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
  const pattern = new RegExp("^([\\p{L}][\\p{L}\\p{N}-]*(?:\\s+[\\p{L}][\\p{L}\\p{N}-]*){0,3})\\s+(" + number + ")\\s+(" + number + ")$", "u");
  const stop = /^(?:vwd\w*|dad\w*|mwd\w*|signal|no|yes|ref|istd|lvl|enter|delete|insert|print|help|ok|area|amt\w*|rsp\w*|compound)$/i;
  let table = false, compound = "", retentionMin: number | undefined;
  for (const line of pages.flatMap(({ lines }) => lines)) {
    // Strip table borders and cell brackets that Tesseract reads from the ChemStation grid.
    const text = line.replace(/[|｜\[\]{}【】]/g, " ").replace(/\s+/g, " ").trim();
    if (/compound|物质|化合物/i.test(text) && /amount|amt|concentration|浓度/i.test(text) && /area|面积/i.test(text)) { table = true; continue; }
    if (!table) continue;
    const match = pattern.exec(text);
    // OCR fragments such as "s o20" or "J2 ops" are not compound names.
    if (match && /\p{L}{4,}|\p{Script=Han}{2,}/u.test(match[1]) &&
      !match[1].split(/\s+/).every((word) => stop.test(word) || (word.length < 4 && !/\p{Script=Han}{2,}/u.test(word)))) {
      const concentrationMgMl = hplcNumber(match[2]), area = hplcNumber(match[3]);
      if (concentrationMgMl !== undefined && area !== undefined && concentrationMgMl >= 0 && area >= 0) {
        rows.push({ compound: normalizeOcrCompound(match[1]), concentrationMgMl, area });
      }
      continue;
    }
    // ChemStation "Calibration Table": # RT Signal Compound Lvl Amt[mg/mL] Area Rsp.Factor …; continuation rows omit the name.
    const tokens = text.split(" ");
    const words = tokens.map((token, index) => ({ token, index }))
      .filter(({ token }) => /^[A-Za-z][A-Za-z0-9-]{3,}$/.test(token) && !stop.test(token));
    // Prefer a recognised (possibly OCR-garbled) analyte name; otherwise only a numbered first row may name a compound.
    const known = words.find(({ token }) => photoreactionAnalyteKey(token) !== undefined);
    const generic = /^\d{1,3}$/.test(tokens[0] ?? "") ? words.filter(({ token }) => token.length >= 6)
      .sort((a, b) => b.token.length - a.token.length)[0] : undefined;
    const nameAt = (known ?? generic)?.index ?? -1;
    if (nameAt >= 0) {
      compound = normalizeOcrCompound(tokens[nameAt]);
      retentionMin = tokens.slice(0, nameAt).map(ocrNumber).find((value) => value !== undefined && value > 0.3 && value < 120 && !Number.isInteger(value));
    }
    if (!compound) continue;
    const values = tokens.slice(nameAt + 1).map(ocrNumber);
    // Accept only rows whose response factor (Amt/Area) confirms both numbers.
    for (let index = 0; index + 2 < values.length; index++) {
      const [concentrationMgMl, area, factor] = values.slice(index, index + 3);
      if (concentrationMgMl === undefined || area === undefined || factor === undefined || !(concentrationMgMl > 0) || !(area > 0) || !(factor > 0)) continue;
      if (Math.abs(concentrationMgMl / area - factor) / factor <= 0.03) {
        rows.push({ compound, concentrationMgMl, area, retentionMin });
        break;
      }
    }
  }
  return calibrationCurves(rows, source, "OCR 待复核", true);
}

/** Number token with common OCR repairs (9.4175%-5 → 9.4175e-5, trailing cell punctuation). */
function ocrNumber(token: string | undefined): number | undefined {
  if (!token) return;
  const value = token.replace(/^[^\d.+-]+|[^\d.]+$/g, "").replace(/(\d)[%¥$sS]-(\d)/, "$1e-$2").replace(/(\d)e(\d)$/, "$1e-$2");
  return hplcNumber(value);
}

/** Re-joins decimals that OCR split with spaces ("3948 .77144", "10792. 7512"). */
export function repairOcrDecimals(line: string): string {
  return line.replace(/(\d)\s+\.\s*(\d)/g, "$1.$2").replace(/(\d)\.\s+(\d)/g, "$1.$2");
}

function ocrEquations(pages: SourceTextPage[], source: ReportSource): HplcCurve[] {
  const curves: HplcCurve[] = [];
  for (const { page, lines: raw } of pages) {
    const lines = raw.map(repairOcrDecimals);
    const heading = lines.findIndex((line) => /\bcal[il1]bration\s+curve\b/i.test(line));
    if (heading < 0) continue;
    const text = lines.slice(heading, heading + 6);
    const name = text.map((line) => /^\s*([\p{L}][\p{L}\p{N} -]{1,60}),\s*V[MWI]\w+\s*[A-Z]\b/iu.exec(line)).find(Boolean)?.[1];
    const equation = text.map((line) =>
      /(?:Area|Araa|Ares|Arca|Ama)\s*=\s*(\d+(?:[., ]\d+)?)\s*[*×°"“”'x]?\s*Am[t:]?\s*([+−-])\s*(\d+(?:[.,]\d+)?)/iu.exec(line)).find(Boolean);
    if (!name || !equation) continue;
    const slope = hplcNumber(equation[1].replace(/[ ,]/, "."));
    const intercept = hplcNumber(equation[3].replace(",", "."));
    if (!slope || intercept === undefined) continue;
    const correlation = lines.map((line) => /\bCo[rm][a-z]{3,10}[:;]?\s*(\d[.,]\d+)/i.exec(line)).find(Boolean)?.[1];
    curves.push({ id: source.fileID + "-ocr-equation-" + page, fileID: source.fileID,
      source: source.path + " · 第 " + page + " 页 OCR", compound: normalizeOcrCompound(name), slope,
      intercept: equation[2] === "+" ? intercept : -intercept,
      correlation: hplcNumber(correlation?.replace(",", ".")), points: [], method: "reported", review: "pending" });
  }
  return curves;
}

const OCR_MAX_SIDE = 3600;
const OCR_MAX_PIXELS = 7_400_000;

function boundedScale(width: number, height: number, wanted: number) {
  return Math.min(wanted, OCR_MAX_SIDE / Math.max(width, height), Math.sqrt(OCR_MAX_PIXELS / (width * height)));
}

/** Small screenshots (ChemStation calibration windows, ~500 px) are upscaled 2× before Tesseract. */
async function upscaledImage(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const image = await loadImage(Buffer.from(bytes));
    if (!(image.width > 0 && image.height > 0) || Math.max(image.width, image.height) >= 1600) return bytes;
    const scale = boundedScale(image.width, image.height, 2);
    if (scale <= 1.05) return bytes;
    const canvas = createCanvas(Math.ceil(image.width * scale), Math.ceil(image.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Uint8Array(canvas.toBuffer("image/png"));
  } catch {
    return bytes;
  }
}

/** Renders scanned PDF pages at ≥2× the default OCR resolution (at least 3× the PDF point size, ~2600 px). */
async function renderedPdfPages(bytes: Uint8Array, pages: number[]): Promise<Map<number, Uint8Array>> {
  const result = new Map<number, Uint8Array>();
  let loading: PDFDocumentLoadingTask | undefined;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    loading = getDocument({ data: Uint8Array.from(bytes), stopAtErrors: true, useWorkerFetch: false, useSystemFonts: true });
    const pdf = await loading.promise;
    for (const number of pages) {
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      if (!(base.width > 0 && base.height > 0)) continue;
      const viewport = page.getViewport({ scale: boundedScale(base.width, base.height, Math.max(3, 2600 / Math.max(base.width, base.height))) });
      const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: "white" }).promise;
      result.set(number, new Uint8Array(canvas.toBuffer("image/png")));
      page.cleanup();
    }
  } catch {
    // Fall back to the OCR service's own rasterization.
  } finally {
    await loading?.destroy().catch(() => undefined);
  }
  return result;
}

export async function readHplcFile(
  bytes: Uint8Array, source: ReportSource, ocrEngine: DocumentOcrService,
): Promise<ReadHplcFile> {
  const extension = extname(source.path).toLowerCase();
  if (/^\.(?:xlsx|xls|csv)$/.test(extension)) return readWorkbook(bytes, source, extension === ".csv");
  const pdf = extension === ".pdf";
  let pages = pdf ? await pdfHplcText(bytes) : [{ page: 1, lines: [] }];
  const emptyPages = pages.filter(({ lines }) => lines.join("").replace(/[^\p{L}\p{N}]/gu, "").length < 36).map(({ page }) => page);
  let ocr = false;
  const issues: string[] = [];
  const rendered = pdf && emptyPages.length ? await renderedPdfPages(bytes, emptyPages) : new Map<number, Uint8Array>();
  const image = pdf ? undefined : await upscaledImage(bytes);
  for (let index = 0; index < emptyPages.length;) {
    const from = emptyPages[index++];
    let to = from;
    const page = rendered.get(from);
    // Pages rendered here at high resolution are recognised one at a time as images.
    if (!page) while (to - from < 5 && emptyPages[index] === to + 1 && !rendered.has(to + 1)) { to++; index++; }
    try {
      const result = await ocrEngine.recognize(page
        ? { jobID: randomUUID(), kind: "image", language: "chi_sim+eng", bytes: page, from: 1, to: 1 }
        : { jobID: randomUUID(), kind: pdf ? "pdf" : "image", language: "chi_sim+eng", bytes: image ?? bytes, from, to });
      if (result.truncated) issues.push("OCR 文字达到单次上限，部分文字需按页复核。");
      ocr = true;
      const recognized = new Map(result.pages.map((item) => [page ? from : item.page, item.text.split(/\r?\n/)]));
      pages = pages.map((item) => recognized.has(item.page) ? { ...item, lines: recognized.get(item.page)! } : item);
    } catch (error) {
      if (!pdf) throw error;
      issues.push(`第 ${from}–${to} 页 OCR 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const result = parseChemStation(pages, source, ocr);
  const curves = result.curves.length ? result.curves : ocr ? [...ocrEquations(pages, source), ...ocrTable(pages, source)] : [];
  const reports = result.report ? [result.report] : [];
  const references = !reports.length || ocr ? [sourceRef(source, basename(source.path),
    pages.map((page) => `[${page.page}]\n${page.lines.join("\n")}`).join("\n\n"))] : [];
  return { format: result.report?.format ?? (curves.length ? "calibration" : "unidentified"), reports, curves, references,
    issues: [...issues, ...result.issues,
      ...(curves.some((curve) => curve.review === "pending") ? ["OCR 或不完整的校准记录需要对照原页确认。"] : []),
      ...(!reports.length && !curves.length ? ["未识别出可核验的峰表或校准数据。"] : [])], ocr };
}
