import { compoundKey, sampleNameFromPath, type HplcCurve, type HplcPeak, type HplcReport, type ReportFormat } from "./types.js";

export interface SourceTextPage { page: number; lines: string[] }
export interface ReportSource { fileID: string; path: string }
export interface ParsedHplcReport { report?: HplcReport; curves: HplcCurve[]; issues: string[] }

const numberPattern = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
const numeric = new RegExp("^" + numberPattern + "$");
const positive = (n: number | undefined) => n !== undefined && n > 0;
const amountUnit = /(?<![\p{L}\p{N}])(mg\s*\/\s*ml|[µμu]g\s*\/\s*ml|mg\s*\/\s*l|ppm)\b/iu;

export function hplcNumber(input: unknown): number | undefined {
  if (typeof input === "number") return Number.isFinite(input) ? input : undefined;
  if (typeof input !== "string") return undefined;
  const value = input.trim().replaceAll("−", "-");
  if (!numeric.test(value)) return undefined;
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
}

function quantityMgMl(value: number | undefined, unit: string | undefined): number | undefined {
  if (value === undefined || !unit) return undefined;
  const key = unit.replace(/\s+/g, "").toLowerCase();
  if (key === "mg/ml") return value;
  if (/^(?:[µμu]g\/ml|mg\/l)$/.test(key)) return value / 1000;
  return undefined;
}

function clean(line: string): string {
  return line.replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\t ]+/g, " ").trim();
}

function capture(lines: string[], pattern: RegExp): string | undefined {
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match?.[1]?.trim()) return match[1].trim();
  }
}

function peakFromLine(
  line: string, format: ReportFormat, index: number, page: number, wavelengthNm?: number, unit?: string,
): HplcPeak | undefined {
  const tokens = line.split(/\s+/);
  const first = hplcNumber(tokens[0]), second = hplcNumber(tokens[1]);
  const numbered = format === "area-percent" && Number.isInteger(first) && second !== undefined;
  const retentionMin = numbered ? second : first;
  if (retentionMin === undefined || retentionMin < 0 || /^[0-9]+$/.test(line)) return undefined;
  let position = numbered ? 2 : 1;
  const extras: string[] = [];
  while (/^[A-Z][A-Z0-9]{0,3}$/.test(tokens[position] ?? "")) extras.push(tokens[position++]);
  // An explicitly headed table may contain no peak qualifier.
  if (tokens[position] === "--") position++;
  let area = hplcNumber(tokens[position]);
  let widthMin: number | undefined, height: number | undefined, areaPercent: number | undefined;
  let reportedAmount: number | undefined, amtArea: number | undefined, compound: string | undefined;
  if (format === "area-percent") {
    widthMin = area;
    area = hplcNumber(tokens[position + 1]);
    height = hplcNumber(tokens[position + 2]);
    areaPercent = hplcNumber(tokens[position + 3]);
    if (widthMin === undefined || height === undefined || areaPercent === undefined) return undefined;
  } else {
    amtArea = hplcNumber(tokens[position + 1]);
    reportedAmount = hplcNumber(tokens[position + 2]);
    const name = tokens.slice(position + 3);
    if (name.length > 1 && /^\d+$/.test(name[0])) name.shift();
    compound = name.join(" ").trim() || undefined;
    if (amtArea === undefined && reportedAmount === undefined) return undefined;
  }
  if (area === undefined) return undefined;
  return {
    id: "peak-" + (index + 1), number: numbered ? first! : index + 1, retentionMin,
    type: extras.join(" ") || undefined, area, widthMin, height, areaPercent, amountPerArea: amtArea, reportedAmount,
    reportedAmountUnit: reportedAmount === undefined ? undefined : unit,
    amountMgMl: quantityMgMl(reportedAmount, unit), compound, wavelengthNm, page, line,
  };
}

function readCurves(lines: string[], source: ReportSource, reportID: string | undefined, ocr: boolean): HplcCurve[] {
  const result: HplcCurve[] = [];
  const label = new RegExp("^(?:(?:Area|Response)\\s+)?(.+?)\\s+at\\s+(?:exp\\.\\s*)?RT\\s*:\\s*(" + numberPattern + ")", "i");
  const linearEquation = new RegExp("(?:Area|y)\\s*=\\s*(" + numberPattern + ")\\s*[×*x]?\\s*(?:Amt|Concentration|x)\\s*([+-])\\s*(" + numberPattern + ")", "i");
  const value = (line: string, name: string) =>
    hplcNumber(new RegExp("(?:^|\\s)(?:" + name + ")\\s*[:=]\\s*(" + numberPattern + ")", "i").exec(line)?.[1]);
  let curve: HplcCurve | undefined;
  const finish = () => {
    if (!curve) return;
    if (positive(curve.slope) && curve.intercept !== undefined) result.push(curve);
  };
  for (const line of lines) {
    const match = label.exec(line);
    const simple = /^(?:Compound(?:\s+Name)?|Analyte|物质)\s*[:：]\s*(.+)$/i.exec(line);
    if (match || simple) {
      finish();
      curve = {
        id: source.fileID + "-curve-" + (result.length + 1), fileID: source.fileID, reportID, source: source.path,
        compound: (match?.[1] ?? simple![1]).trim(), retentionMin: hplcNumber(match?.[2]), points: [],
        method: "reported", review: ocr ? "pending" : "embedded",
      };
      continue;
    }
    if (!curve) continue;
    const equation = linearEquation.exec(line);
    if (equation) {
      curve.slope = hplcNumber(equation[1]);
      const intercept = hplcNumber(equation[3]);
      if (intercept !== undefined) curve.intercept = equation[2] === "-" ? -intercept : intercept;
    }
    curve.slope = value(line, "m|Slope") ?? curve.slope;
    curve.intercept = value(line, "b|Intercept") ?? curve.intercept;
    curve.correlation = value(line, "Correlation(?:\\s+Coefficient)?") ?? curve.correlation;
    curve.r2 = value(line, "R(?:²|\\^2|2)") ?? curve.r2;
    curve.residualSD = value(line, "Residual\\s+Std\\.?\\s+Dev\\.?(?:iation)?|Residual\\s+Standard\\s+Deviation") ?? curve.residualSD;
    const range = new RegExp("(?:Calibration|Concentration|校准)\\s*(?:Range|范围)\\s*[:：]\\s*(" + numberPattern + ")\\s*(?:–|~|至|to|-)\\s*(" + numberPattern + ")\\s*mg\\s*/\\s*ml", "i").exec(line);
    if (range) {
      const low = Number(range[1]), high = Number(range[2]);
      if (low >= 0 && low < high && Number.isFinite(high)) curve.rangeMgMl = [low, high];
    }
  }
  finish();
  return result;
}

/** Parses only rows that belong to a report peak table, preserving reported amounts and original row text. */
export function parseChemStation(pages: readonly SourceTextPage[], source: ReportSource, ocr = false): ParsedHplcReport {
  const lines = pages.flatMap((page) => page.lines.map(clean)).filter(Boolean);
  const format = lines.some((line) => /external standard report/i.test(line)) ? "external-standard"
    : lines.some((line) => /area\s*(?:percent|%)\s*report/i.test(line)) ? "area-percent" : undefined;
  const sampleName = capture(lines, /^\s*Sample Name\s*:\s*(.+)$/i);
  const id = source.fileID + "-sample";
  const curves = readCurves(lines, source, format ? id : undefined, ocr);
  if (!format) return { curves, issues: [] };
  const injectionDate = capture(lines, /\bInjection Date\s*:\s*(.+?)(?=\s+Inj\s*:|$)/i);
  const injectionVolumeUl = hplcNumber(capture(lines, /\bInj(?:ection)?\.? Volume\s*:\s*([\d.]+)\s*[µμu]l/i));
  const peaks: HplcPeak[] = [];
  const notDetected: NonNullable<HplcReport["notDetected"]> = [];
  const noPeaks = lines.some((line) => /^No peaks found\b/i.test(line));
  let active = false, unit: string | undefined, signal: number | undefined, firstSignal: number | undefined;
  let rejected = 0, tableCount = 0;
  for (const page of pages) {
    for (const raw of page.lines) {
      const line = clean(raw);
      const channel = /(?:Wavelength\s*=\s*|\bDAD\d*\s+[A-Z],?\s*Sig\s*=\s*)(\d+(?:\.\d+)?)/i.exec(line);
      if (channel) {
        signal = Number(channel[1]);
        firstSignal ??= signal;
      }
      if (/Ret\.?\s*Time\b/i.test(line) && /\bArea\b/i.test(line) && /\bType\b/i.test(line)) {
        tableCount++;
        active = true;
        unit = amountUnit.exec(line)?.[1];
        continue;
      }
      if (/^(?:Totals?|Calibration Curves|\*\*\* End)/i.test(line)) active = false;
      if (!active) continue;
      const match = amountUnit.exec(line);
      if (match && /^\[|^\(/.test(line)) unit = match[1];
      if (!/^\d[\d.]*\s+/.test(line)) continue;
      if (format === "external-standard") {
        const absent = /^(\d+(?:\.\d+)?)\s+(?:-{1,3}\s+){3,4}(\p{L}[\p{L}\p{N}\s,()\-′']*)$/u.exec(line);
        if (absent) {
          notDetected.push({ compound: absent[2].trim(), retentionMin: Number(absent[1]), page: page.page, line });
          continue;
        }
      }
      const peak = peakFromLine(line, format, peaks.length, page.page, signal, unit);
      if (peak) peaks.push(peak);
      else rejected++;
    }
  }
  const issues: string[] = [];
  if (!sampleName) issues.push("报告缺少内部 Sample Name。");
  if (!noPeaks && (!tableCount || (!peaks.length && !notDetected.length))) issues.push("报告未提取出可验证的峰表。");
  if (rejected) issues.push(`峰表有 ${rejected} 行无法完整解析。`);
  if (peaks.some((item) => item.reportedAmount !== undefined && item.amountMgMl === undefined)) {
    issues.push("报告含量单位无法安全换算为 mg/mL。");
  }
  return {
    report: { id, ...source, format, sampleName, injectionDate, injectionVolumeUl, wavelengthNm: firstSignal,
      peaks, noPeaks, notDetected, mismatched: !!sampleName && compoundKey(sampleName) !== compoundKey(sampleNameFromPath(source.path)) },
    curves, issues,
  };
}
