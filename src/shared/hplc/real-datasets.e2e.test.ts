/// <reference types="node" />
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { expandHplcArchive } from "../../../electron/hplc-archive.js";
import { hplcCsv, hplcReportHtml, hplcXlsx } from "../../../electron/hplc-export.js";
import { repairOcrDecimals } from "../../../electron/hplc-reader.js";
import { HplcStore } from "../../../electron/hplc-store.js";
import {
  analyzeHplc, dedupeHplcCurves, inferHplcGroupRules, retentionWindow,
} from "./analysis.js";
import { parseChemStation } from "./chemstation.js";
import {
  buildHplcDatasetDigest, buildLocalHplcCommentary, datasetFromHplcBatch, datasetFromTrendInput,
  hplcCurveToCsv, parseLocalHplcCurveQuery, resolveHplcCurve, suggestHplcCurvePrompts,
  validateAndNormalizeCurvePlan, type HplcCurveDataset,
} from "./curve-assistant.js";
import {
  analyzeAllHplcPdfReports, analyzeHplcPdfReport, formatPdfStatisticsCsv,
  formatSinglePdfReportMarkdown, reconstructChromatogram, summarizeBatchPdfStatistics,
} from "./pdf-statistics.js";
import {
  applyPhotoreactionPreset, BENZOPHENONE_PHOTOREACTION_PRESET, enrichPhotoreactionCurve,
  normalizeOcrCompound,
} from "./photoreaction-presets.js";
import { findHplcStatisticsTemplate, suggestedHplcTemplateConfig } from "./statistics-template.js";
import { hplcSampleStatistics } from "./statistics.js";
import type { HplcTrendIndicator, HplcTrendSample } from "./trends.js";
import {
  defaultHplcConfig, type HplcBatch, type HplcCurve, type HplcReference, type HplcReport,
} from "./types.js";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const ARCHIVE_TOOL = join(REPO_ROOT, "resources", "hplc-archive", "7z.exe");
const BUNDLED_WORKBOOK = join(REPO_ROOT, "resources", "hplc-workbooks", "HPLC_2024与2025_样品统计.xlsx");

function encodeVint(value: number | bigint): Buffer {
  let n = BigInt(value);
  const out: number[] = [];
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    out.push(byte);
  } while (n > 0n);
  return Buffer.from(out);
}

function u32le(value: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0, 0);
  return b;
}

function rar5Block(type: number, flags: number, body: Buffer, dataArea?: Buffer): Buffer {
  const extra = dataArea ? encodeVint(dataArea.byteLength) : Buffer.alloc(0);
  const content = Buffer.concat([encodeVint(type), encodeVint(flags), extra, body]);
  const sized = Buffer.concat([encodeVint(content.byteLength), content]);
  const header = Buffer.concat([u32le(crc32(sized)), sized]);
  return dataArea ? Buffer.concat([header, dataArea]) : header;
}

/** Builds a spec-compliant stored RAR 5.0 archive in memory for deterministic 7z.exe verification. */
function buildStoredRar5Archive(entries: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const signature = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
  const mainHeader = rar5Block(1, 0, encodeVint(0));
  const fileBlocks = entries.map(({ name, data }) => {
    const raw = Buffer.from(data);
    const nameBytes = Buffer.from(name.replaceAll("\\", "/"), "utf8");
    const body = Buffer.concat([
      encodeVint(0x0004),
      encodeVint(raw.byteLength),
      encodeVint(0x20),
      u32le(crc32(raw)),
      encodeVint(0),
      encodeVint(0),
      encodeVint(nameBytes.byteLength),
      nameBytes,
    ]);
    return rar5Block(2, 0x0002, body, raw);
  });
  const endHeader = rar5Block(5, 0, encodeVint(0));
  return new Uint8Array(Buffer.concat([signature, mainHeader, ...fileBlocks, endHeader]));
}

function collectNonFiniteNumbers(value: unknown, path = "root", found: string[] = []): string[] {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) found.push(`${path}=${String(value)}`);
    return found;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) collectNonFiniteNumbers(value[i], `${path}[${i}]`, found);
    return found;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collectNonFiniteNumbers(v, `${path}.${k}`, found);
  }
  return found;
}

const GROUPS_2025 = [
  "325B-A", "329A-A", "329A-B", "329B-A", "329B-F",
  "330A-A", "330A-B", "330B-A", "330B-B", "330B-F",
] as const;

const GROUPS_2024 = [
  "325B-A", "325B-B", "325B-F",
  "329A-A", "329A-B", "329A-F",
  "329B-A", "329B-B", "329B-F",
  "330A-A", "330A-B", "330A-F",
  "330B-A", "330B-B", "330B-F",
] as const;

/** Inline ChemStation External-Standard PDF text generator matching the 2025 autumn photoreaction format. */
function make2025ChemStationPages(options: {
  internalSampleName: string;
  benzhydrolMgMl?: number;
  benzophenoneMgMl?: number;
  benzopinacoleMgMl: number;
}) {
  const peakLines: string[] = [];
  if (options.benzhydrolMgMl !== undefined) {
    const area = 10792.75122 * options.benzhydrolMgMl - 18.73928;
    peakLines.push(`2.001 BV ${Math.max(5, area).toFixed(4)} 9.265e-5 ${options.benzhydrolMgMl.toFixed(6)} benzhydrol`);
  } else {
    peakLines.push("2.001 - - - benzhydrol");
  }
  if (options.benzophenoneMgMl !== undefined) {
    const area = 10231.14245 * options.benzophenoneMgMl - 13.89691;
    peakLines.push(`2.982 VV ${Math.max(4, area).toFixed(4)} 9.774e-5 ${options.benzophenoneMgMl.toFixed(6)} benzophenone`);
  } else {
    peakLines.push("2.982 - - - benzophenone");
  }
  const pinArea = 14514.23175 * options.benzopinacoleMgMl - 49.43065;
  peakLines.push(`5.834 BB ${Math.max(20, pinArea).toFixed(4)} 6.890e-5 ${options.benzopinacoleMgMl.toFixed(6)} benzopinacole`);

  return [
    {
      page: 1,
      lines: [
        `Sample Name: ${options.internalSampleName}`,
        "Injection Date : 7/27/2026 2:15:08 PM Inj : 1",
        "Inj Volume : 5.000 µl",
        "VWD1 A, Wavelength=210 nm",
        "External Standard Report",
        "RetTime Type Area Amt/Area Amount Grp Name",
        "[min] [mAU*s] [mg/mL]",
        ...peakLines,
        "Totals : 1.00000",
      ],
    },
    {
      page: 2,
      lines: [
        "Calibration Curves",
        "Area benzhydrol at exp. RT: 2.001",
        "VWD1 A, Wavelength=210 nm",
        "Area = 10792.75122 * Amt - 18.73928",
        "Correlation: 0.99986",
        "Residual Std. Dev.: 35.67306",
        "Area benzophenone at exp. RT: 2.982",
        "Area = 10231.14245 * Amt - 13.89691",
        "Correlation: 0.99989",
        "Residual Std. Dev.: 30.98499",
        "Area benzopinacole at exp. RT: 5.834",
        "Area = 14514.23175 * Amt - 49.43065",
        "Correlation: 0.99963",
        "Residual Std. Dev.: 78.86825",
        "*** End of Report ***",
      ],
    },
  ];
}

/** Builds a realistic, self-contained 2025-style batch with 10 groups, 276->3 curve deduplication, template A2 note, and 325B-A-1 <-> 329B-A-1 swap. */
function buildSynthetic2025Batch(): HplcBatch {
  const specs: { fileSample: string; internalSample: string; bh?: number; bp?: number; pin: number }[] = [];
  GROUPS_2025.forEach((group, gIdx) => {
    const count = group === "329A-A" ? 3 : 2;
    for (let rep = 1; rep <= count; rep++) {
      const id = `${group}-${rep}`;
      const swapped = id === "325B-A-1" ? "329B-A-1" : id === "329B-A-1" ? "325B-A-1" : id;
      const outlierBoost = id === "329A-A-3" ? 0.28 : 0;
      specs.push({
        fileSample: id,
        internalSample: swapped,
        bh: gIdx === 9 && rep === 2 ? undefined : Number((0.012 + gIdx * 0.003 + rep * 0.002).toFixed(5)),
        bp: gIdx === 0 && rep === 2 ? undefined : Number((0.015 + (9 - gIdx) * 0.004 + rep * 0.001).toFixed(5)),
        pin: Number((0.11 + gIdx * 0.011 + rep * 0.006 + outlierBoost).toFixed(5)),
      });
    }
  });

  const reports: HplcReport[] = [];
  const rawCurves: HplcCurve[] = [];
  for (const [idx, item] of specs.entries()) {
    const fileID = `f2025-${idx + 1}`;
    const parsed = parseChemStation(
      make2025ChemStationPages({
        internalSampleName: item.internalSample,
        benzhydrolMgMl: item.bh,
        benzophenoneMgMl: item.bp,
        benzopinacoleMgMl: item.pin,
      }),
      { fileID, path: `2025_batch/20260727/${item.fileSample}.pdf` },
    );
    reports.push(parsed.report!);
    rawCurves.push(...parsed.curves);
  }

  const templateRef: HplcReference = {
    fileID: "f2025-xlsx",
    source: "2025_batch/光反应结果统计数据.xlsx",
    name: "Sheet1",
    preview: [
      BENZOPHENONE_PHOTOREACTION_PRESET.reaction.conditionNotes,
      "2025年底学生样品，2026年暑假才测   （修好仪器后）\t二苯甲醇\t\t\t二苯甲酮\t\t\t四苯基乙二醇（即:苯嚬哪醇）",
      "编号\tHPLC (mg/mL)\t折算为反应液里总质量\t产率（%）\tHPLC (mg/mL)\t折算为反应液里总质量\t剩余量（%）（或者设为conversion (%)）\tHPLC (mg/mL)\t折算为反应液里总质量\t产率（%）",
    ].join("\n"),
  };

  const deduped = dedupeHplcCurves(rawCurves);
  const curves = deduped.curves.map((c) => enrichPhotoreactionCurve(c) ?? c);
  const batch: HplcBatch = {
    schema: 1,
    id: "11111111-2222-3333-4444-555555555555",
    name: "2025秋季光反应批次",
    createdAt: "2026-12-06T00:00:00.000Z",
    revision: 0,
    files: reports.map((r) => ({ id: r.fileID, path: r.path, format: "external-standard", state: "parsed" })),
    reports,
    curves,
    references: [templateRef],
    config: defaultHplcConfig([
      { id: "bh", name: "benzhydrol", role: "reference", retentionMin: 2.001 },
      { id: "bp", name: "benzophenone", role: "reference", retentionMin: 2.982 },
      { id: "pin", name: "benzopinacole", role: "reference", retentionMin: 5.834 },
    ]),
    importWarnings: [],
    analysis: { results: [], warnings: [] },
    audit: [],
  };

  const template = findHplcStatisticsTemplate(batch.references)!;
  batch.config = suggestedHplcTemplateConfig(batch, template)!;
  batch.audit.push(...applyPhotoreactionPreset(batch, batch.createdAt));
  batch.config.groupRules = inferHplcGroupRules(batch.reports.map((r) => r.sampleName ?? ""));
  batch.analysis = analyzeHplc(batch.reports, batch.curves, batch.config, batch.importWarnings);
  return batch;
}

/** Inline ChemStation Area-Percent PDF text generator matching the 2024 autumn photoreaction format. */
function make2024AreaPercentPages(
  sampleName: string,
  peaks: readonly { rt: number; width: number; area: number; height: number }[],
  noPeaks = false,
) {
  const totalArea = peaks.reduce((s, p) => s + p.area, 0) || 1;
  return [
    {
      page: 1,
      lines: [
        `Sample Name: ${sampleName}`,
        "Injection Date : 12/12/2024 4:10:00 PM Inj : 1",
        "Inj Volume : 5.000 µl",
        "VWD1 A, Wavelength=210 nm",
        "Area Percent Report",
        ...(noPeaks
          ? ["No peaks found"]
          : [
              "Peak# RetTime Type Width Area Height Area%",
              "[min] [min] [mAU*s] [mAU] [%]",
              ...peaks.map(
                (p, i) =>
                  `${i + 1} ${p.rt.toFixed(3)} BB ${p.width.toFixed(4)} ${p.area.toFixed(2)} ${p.height.toFixed(2)} ${((p.area / totalArea) * 100).toFixed(4)}`,
              ),
              `Totals : ${totalArea.toFixed(2)} 100.0000`,
            ]),
      ],
    },
  ];
}

/** Builds a realistic, self-contained 2024-style Area-Percent batch with 15 groups, 325B-A02 (5.669) & 325B-A03 (5.675) RT drift, 3.068 impurity, trace < b peak, ACN blank, and pending corrupted OCR curve. */
function buildSynthetic2024Batch(): HplcBatch {
  const reports: HplcReport[] = [];
  let seq = 0;
  const addReport = (folder: string, sample: string, peaks: { rt: number; width: number; area: number; height: number }[], noPeaks = false) => {
    const fileID = `f2024-${++seq}`;
    const parsed = parseChemStation(make2024AreaPercentPages(sample, peaks, noPeaks), {
      fileID,
      path: `2024_batch/${folder}/${sample}.PDF`,
    });
    reports.push(parsed.report!);
  };

  // Real-world drifted samples in 325B-A group:
  // 325B-A02: benzopinacole at 5.669 min (-0.107 min drift), trace benzhydrol peak below intercept (area 5.2 < 12.303)
  addReport("20241211", "325B-A02", [
    { rt: 1.026, width: 0.042, area: 49.4, height: 18.2 },
    { rt: 1.976, width: 0.048, area: 5.2, height: 1.8 },
    { rt: 2.607, width: 0.055, area: 30.6, height: 8.9 },
    { rt: 5.669, width: 0.092, area: 2009.8, height: 342.1 },
    { rt: 8.361, width: 0.11, area: 28.6, height: 4.1 },
  ]);
  // 325B-A03: benzopinacole at 5.675 min (-0.101 min drift) + 3.068 min nearby impurity (+0.126 min from 2.942 benzophenone)
  addReport("20241211", "325B-A03", [
    { rt: 1.978, width: 0.049, area: 148.5, height: 47.0 },
    { rt: 2.942, width: 0.058, area: 95.4, height: 26.5 },
    { rt: 3.068, width: 0.054, area: 42.0, height: 12.1 },
    { rt: 5.675, width: 0.094, area: 1989.7, height: 336.4 },
  ]);
  addReport("20241211", "325B-A04", [
    { rt: 1.979, width: 0.05, area: 162.0, height: 50.2 },
    { rt: 2.941, width: 0.06, area: 88.0, height: 24.1 },
    { rt: 5.774, width: 0.095, area: 1890.0, height: 320.0 },
  ]);

  // Remaining 14 groups (≥2 replicates each; 329A-A gets 4 replicates with one outlier so group Z-score is exercised)
  GROUPS_2024.slice(1).forEach((group, idx) => {
    const reps = group === "329A-A" ? 4 : 2;
    for (let r = 1; r <= reps; r++) {
      const label = `${group}${String(r).padStart(2, "0")}`;
      const folder = idx < 5 ? "20241211" : idx < 10 ? "20241213" : "20241218";
      const pinArea = group === "329A-A" && r === 4 ? 3650 : 1550 + idx * 55 + r * 35;
      const peaks = [
        { rt: 1.978, width: 0.05, area: 120 + idx * 14 + r * 8, height: 38 + idx * 3 },
        ...(idx % 2 === 0 ? [{ rt: 2.942, width: 0.059, area: 140 + (14 - idx) * 18 + r * 6, height: 42 + idx * 2 }] : []),
        { rt: 5.776, width: 0.096, area: pinArea, height: pinArea / 6 },
      ];
      addReport(folder, label, peaks);
    }
  });

  // Solvent blank ACN.PDF with "No peaks found"
  addReport("20241218", "ACN", [], true);

  // Simulate a pending corrupted OCR curve ("9348.77" misread of "9948.77144") from scanned calibration PDF
  const corruptedOcrCurves: HplcCurve[] = [
    {
      id: "cal-ocr-equation-2",
      fileID: "cal-pdf",
      source: "2024_batch/外标法标准曲线.pdf · 第 2 页 OCR",
      compound: normalizeOcrCompound("benzophanons"),
      slope: 9348.77144,
      intercept: 12.651786,
      correlation: 0.99996,
      points: [],
      method: "reported",
      review: "pending",
    },
  ];

  const batch: HplcBatch = {
    schema: 1,
    id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    name: "2024秋季光反应批次",
    createdAt: "2026-12-06T00:00:00.000Z",
    revision: 0,
    files: reports.map((r) => ({ id: r.fileID, path: r.path, format: "area-percent", state: "parsed" })),
    reports,
    curves: corruptedOcrCurves,
    references: [],
    config: defaultHplcConfig(),
    importWarnings: [],
    analysis: { results: [], warnings: [] },
    audit: [],
  };

  batch.audit.push(...applyPhotoreactionPreset(batch, batch.createdAt));
  batch.config.groupRules = inferHplcGroupRules(batch.reports.map((r) => r.sampleName ?? ""));
  batch.analysis = analyzeHplc(batch.reports, batch.curves, batch.config, batch.importWarnings);
  return batch;
}

/** Loads the bundled reference workbook via the renderer preview/trend pipeline (dynamic specifier keeps NodeNext outDir isolated). */
async function loadBundledWorkbookDatasets(): Promise<{
  sheetNames: string[];
  headingRows: number[];
  wb2025: HplcCurveDataset;
  wb2024: HplcCurveDataset;
}> {
  const bytes = new Uint8Array(await readFile(BUNDLED_WORKBOOK));
  const previewUrl = new URL("../../renderer/hplc/workbookPreview.ts", import.meta.url).href;
  const trendsUrl = new URL("../../renderer/hplc/workbookTrends.ts", import.meta.url).href;
  const { readPreviewWorkbook } = (await import(previewUrl)) as {
    readPreviewWorkbook(data: Uint8Array, filename: string): {
      sheets: { name: string; headingRows: number; rows: unknown[][] }[];
    };
  };
  const { workbookTrendData } = (await import(trendsUrl)) as {
    workbookTrendData(sheet: unknown): { samples: HplcTrendSample[]; indicators: HplcTrendIndicator[] };
  };

  const preview = readPreviewWorkbook(bytes, "HPLC_2024与2025_样品统计.xlsx");
  const [s2025, s2024] = preview.sheets;
  const t2025 = workbookTrendData(s2025);
  const t2024 = workbookTrendData(s2024);

  return {
    sheetNames: preview.sheets.map((s) => s.name),
    headingRows: preview.sheets.map((s) => s.headingRows),
    wb2025: datasetFromTrendInput({
      id: "wb-2025",
      title: s2025.name,
      sourceKind: "workbook",
      samples: t2025.samples,
      indicators: t2025.indicators,
    }),
    wb2024: datasetFromTrendInput({
      id: "wb-2024",
      title: s2024.name,
      sourceKind: "workbook",
      samples: t2024.samples,
      indicators: t2024.indicators,
    }),
  };
}

const sharedBatch2025 = buildSynthetic2025Batch();
const sharedBatch2024 = buildSynthetic2024Batch();
const dsBatch2025 = datasetFromHplcBatch(sharedBatch2025);
const dsBatch2024 = datasetFromHplcBatch(sharedBatch2024);

describe("real-world HPLC archive extraction and HplcStore import", () => {
  it("expands stored RAR5 and ZIP archives via bundled 7z.exe and imports nested reports cleanly", async () => {
    const temp = await mkdtemp(join(tmpdir(), "hplc-e2e-arch-"));
    try {
      const csvReport = new TextEncoder().encode(
        [
          "Sample Name,Compound,RT (min),Peak Area,Concentration (mg/mL)",
          "325B-A-2,benzhydrol,2.001,197.12,0.02000",
          "325B-A-2,benzophenone,2.982,293.04,0.03000",
          "325B-A-2,benzopinacole,5.834,1982.56,0.14000",
          "325B-A-3,benzhydrol,2.002,251.08,0.02500",
          "325B-A-3,benzophenone,2.981,190.73,0.02000",
          "325B-A-3,benzopinacole,5.835,2127.70,0.15000",
        ].join("\n"),
      );
      const templateBook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        templateBook,
        XLSX.utils.aoa_to_sheet([
          [BENZOPHENONE_PHOTOREACTION_PRESET.reaction.conditionNotes],
          ["2025测试批次", "二苯甲醇", undefined, undefined, "二苯甲酮", undefined, undefined, "四苯基乙二醇（即:苯频哪醇）"],
          ["编号", "HPLC (mg/mL)", "折算为反应液里总质量", "产率（%）", "HPLC (mg/mL)", "折算为反应液里总质量", "剩余量（%）", "HPLC (mg/mL)", "折算为反应液里总质量", "产率（%）"],
        ]),
        "Sheet1",
      );
      const xlsxBytes = new Uint8Array(XLSX.write(templateBook, { type: "buffer", bookType: "xlsx" }) as Buffer);

      // 1) RAR5 archive extraction + HplcStore.import
      const rarBytes = buildStoredRar5Archive([
        { name: "20260727/peaks.csv", data: csvReport },
        { name: "光反应结果统计数据.xlsx", data: xlsxBytes },
      ]);
      const rarPath = join(temp, "photoreaction.rar");
      await writeFile(rarPath, rarBytes);
      const rarEntries = await expandHplcArchive(ARCHIVE_TOOL, rarPath, join(temp, "rar-extracted"));
      expect(rarEntries.map((e) => e.path).sort()).toEqual(["20260727/peaks.csv", "光反应结果统计数据.xlsx"]);

      const store = new HplcStore(join(temp, "store"), ARCHIVE_TOOL);
      const rarBatch = await store.import(
        [{ path: "photoreaction.rar", size: rarBytes.byteLength, load: async () => rarBytes }],
        "RAR5 导入验证",
      );
      expect(rarBatch.files).toHaveLength(3);
      expect(rarBatch.files.every((f) => f.state === "parsed")).toBe(true);
      expect(rarBatch.reports).toHaveLength(2);
      expect(rarBatch.config.analytes).toHaveLength(3);
      expect(rarBatch.config.groupRules.map((g) => g.group)).toEqual(["325B-A"]);

      // 2) ZIP archive creation via 7z.exe + expandHplcArchive + HplcStore.import
      const zipSrc = join(temp, "zip-src");
      await writeFile(join(temp, "peaks.csv"), csvReport);
      const zipPath = join(temp, "photoreaction.zip");
      await execFileAsync(ARCHIVE_TOOL, ["a", "-tzip", "-y", zipPath, join(temp, "peaks.csv")]);
      const zipEntries = await expandHplcArchive(ARCHIVE_TOOL, zipPath, zipSrc);
      expect(zipEntries).toHaveLength(1);
      const zipBytes = new Uint8Array(await readFile(zipPath));
      const zipBatch = await store.import(
        [{ path: "photoreaction.zip", size: zipBytes.byteLength, load: async () => zipBytes }],
        "ZIP 导入验证",
      );
      expect(zipBatch.reports).toHaveLength(2);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });

  it("rejects mismatched archive signatures safely without crashing the batch", async () => {
    const temp = await mkdtemp(join(tmpdir(), "hplc-e2e-spoof-"));
    try {
      const store = new HplcStore(join(temp, "store"), ARCHIVE_TOOL);
      const fakeRarWithZipMagic = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 1, 2, 3, 4]);
      const batch = await store.import(
        [{ path: "spoofed.rar", size: fakeRarWithZipMagic.byteLength, load: async () => fakeRarWithZipMagic }],
        "伪造扩展名测试",
      );
      expect(batch.files[0].state).toBe("failed");
      expect(batch.importWarnings[0]).toMatchObject({ code: "import-failed", severity: "error" });
      expect(batch.importWarnings[0].reason).toContain("压缩包的实际格式与扩展名不符");
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
});

describe("2025 autumn photoreaction batch quantification, swap QC, and workbook export", () => {
  it("deduplicates embedded ChemStation curves to 3 shared [0.01, 0.50] 6-point curves, configures 3 analytes, and infers 10 groups", () => {
    expect(sharedBatch2025.reports).toHaveLength(21);
    expect(sharedBatch2025.config.analytes.map((a) => [a.name, a.role, a.retentionMin, a.molecularWeight])).toEqual([
      ["benzhydrol", "product", 2.001, 184.23],
      ["benzophenone", "substrate", 2.982, 182.22],
      ["benzopinacole", "product", 5.834, 366.46],
    ]);
    expect(sharedBatch2025.curves).toHaveLength(3);
    for (const curve of sharedBatch2025.curves) {
      expect(curve.review).toBe("embedded");
      expect(curve.rangeMgMl).toEqual([0.01, 0.5]);
      expect(curve.points).toHaveLength(6);
      expect(curve.reportIDs).toHaveLength(21);
    }
    expect(sharedBatch2025.config.groupRules.map((g) => g.group)).toEqual([...GROUPS_2025]);
    expect(sharedBatch2025.analysis.warnings.filter((w) => w.code === "ambiguous-peak")).toHaveLength(0);
  });

  it("flags the 325B-A-1 <-> 329B-A-1 sample swap, excludes both until reviewed, and separates file vs report IDs in the table", () => {
    const swapWarnings = sharedBatch2025.analysis.warnings.filter((w) => w.code === "name-mismatch");
    expect(swapWarnings).toHaveLength(2);

    const table = hplcSampleStatistics([sharedBatch2025]);
    const col = (row: (string | number | undefined)[], label: string) => row[table.headers.indexOf(label)];
    const file325 = table.rows.find((r) => r.sample.path.endsWith("/325B-A-1.pdf"))!;
    const file329 = table.rows.find((r) => r.sample.path.endsWith("/329B-A-1.pdf"))!;

    expect(file325.sample.excluded).toBe(true);
    expect(file329.sample.excluded).toBe(true);
    expect(col(file325.values, "样品状态")).toBe("编号待核对");
    expect(col(file325.values, "文件名编号")).toBe("325B-A-1");
    expect(col(file325.values, "报告原编号")).toBe("329B-A-1");
    expect(String(col(file325.values, "定量及质量提示"))).toContain("文件名编号 325B-A-1 ≠ 报告内 Sample Name 329B-A-1");

    // Confirming sample identity clears exclusion and emits name-mismatch-reviewed
    const confirmedConfig = structuredClone(sharedBatch2025.config);
    confirmedConfig.reviews[file325.sample.id] = { identityConfirmed: true, correctedName: "325B-A-1" };
    const reanalyzed = analyzeHplc(sharedBatch2025.reports, sharedBatch2025.curves, confirmedConfig);
    const updated = reanalyzed.results.find((r) => r.id === file325.sample.id)!;
    expect(updated.excluded).toBe(false);
    expect(updated.sample).toBe("325B-A-1");
    expect(reanalyzed.warnings.map((w) => w.code)).toContain("name-mismatch-reviewed");
  });

  it("preserves A1/A2 notes, places conversion next to substrate remaining %, and exports valid 8-tab XLSX, CSV, and HTML", () => {
    const table = hplcSampleStatistics([sharedBatch2025]);
    expect(table.notes).toContain("二苯甲酮（36.4 mg, 0.2 mmol）");
    expect(table.batchNote).toContain("2025年底学生样品");
    expect(table.compounds.map((c) => c.title)).toEqual(["二苯甲醇", "二苯甲酮", "四苯基乙二醇（即:苯嚬哪醇）"]);
    expect(table.compounds[1].headers).toEqual([
      "HPLC (mg/mL)",
      "折算为反应液里总质量",
      "剩余量（%）（或者设为conversion (%)）",
      "转化率 (%)",
    ]);

    const xlsxBytes = hplcXlsx([sharedBatch2025]);
    const wb = XLSX.read(xlsxBytes, { type: "buffer", cellNF: true });
    expect(wb.SheetNames).toEqual([
      "样品统计表", "Overview", "Sample Results", "Peak Data",
      "Calibration", "Reaction Parameters", "Group Statistics", "QC Warnings",
    ]);
    const statsSheet = wb.Sheets["样品统计表"];
    expect(String(statsSheet.A1?.v)).toContain("二苯甲酮光反应的结果统计");
    expect(String(statsSheet.A2?.v)).toContain("2025年底学生样品");
    expect(statsSheet.A3?.v).toBe("编号");
    expect((statsSheet["!merges"] ?? []).length).toBeGreaterThanOrEqual(4);

    const csvBytes = hplcCsv([sharedBatch2025]);
    const csvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csvBytes);
    expect(csvText.startsWith("\uFEFF\"Batch\"")).toBe(true);
    const html = hplcReportHtml([sharedBatch2025]);
    expect(html).toContain("2025秋季光反应批次");
    expect(html).toContain("name-mismatch");
  });
});

describe("2024 autumn photoreaction calibration recovery, adaptive RT window, and OCR hygiene", () => {
  it("applies verified 2024 5-point [0.01, 0.25] curves, retires corrupted 9348.77 OCR curves, and infers 15 groups", () => {
    expect(sharedBatch2024.reports).toHaveLength(34);
    expect(sharedBatch2024.config.analytes.map((a) => [a.name, a.role, a.retentionMin])).toEqual([
      ["benzhydrol", "product", 1.978],
      ["benzophenone", "substrate", 2.942],
      ["benzopinacole", "product", 5.776],
    ]);
    expect(sharedBatch2024.curves).toHaveLength(3);
    for (const curve of sharedBatch2024.curves) {
      expect(curve.review).toBe("reviewed");
      expect(curve.rangeMgMl).toEqual([0.01, 0.25]);
      expect(curve.points).toHaveLength(5);
      expect(String(curve.slope)).not.toContain("9348");
    }
    expect(sharedBatch2024.curves.map((c) => c.slope)).toEqual([10462.5835, 9948.77144, 13769.044]);
    expect(sharedBatch2024.config.groupRules).toHaveLength(15);
    expect(sharedBatch2024.config.groupRules.map((g) => g.group)).toEqual([...GROUPS_2024]);
  });

  it("matches 325B-A02 (5.669 min) and 325B-A03 (5.675 min) with 0 ambiguous peaks, ignores 3.068 min impurity, and clamps trace < intercept", () => {
    expect(retentionWindow(2.942, 0.1)).toBe(0.1);
    expect(retentionWindow(5.776, 0.1)).toBeCloseTo(0.124184, 5);
    expect(sharedBatch2024.analysis.warnings.filter((w) => w.code === "ambiguous-peak")).toHaveLength(0);

    const a02 = sharedBatch2024.analysis.results.find((r) => r.sample === "325B-A02")!;
    const a03 = sharedBatch2024.analysis.results.find((r) => r.sample === "325B-A03")!;

    const pinA02 = a02.measurements.find((m) => m.compound === "benzopinacole")!;
    expect(pinA02).toMatchObject({ state: "matched", retentionMin: 5.669 });
    expect(pinA02.concentrationMgMl).toBeCloseTo(0.144467, 5);
    expect(pinA02.yieldPct).toBeCloseTo(78.8448, 3);

    // Trace benzhydrol peak (area 5.2 < intercept 12.303291) clamps cleanly to 0
    const bhA02 = a02.measurements.find((m) => m.compound === "benzhydrol")!;
    expect(bhA02.concentrationMgMl).toBe(0);
    expect(bhA02.yieldPct).toBe(0);

    const pinA03 = a03.measurements.find((m) => m.compound === "benzopinacole")!;
    const bpA03 = a03.measurements.find((m) => m.compound === "benzophenone")!;
    expect(pinA03).toMatchObject({ state: "matched", retentionMin: 5.675 });
    expect(pinA03.yieldPct).toBeCloseTo(78.0476, 3);
    expect(bpA03).toMatchObject({ state: "matched", retentionMin: 2.942 });
  });

  it("normalizes ChemStation OCR compound misspellings and repairs space-split decimal slopes", () => {
    expect(
      ["benzophanons", "banzopinacale", "penzpnaoe", "penayao", "Tennyarl", "benzopinacale"].map(normalizeOcrCompound),
    ).toEqual(["benzophenone", "benzopinacole", "benzopinacole", "benzhydrol", "benzhydrol", "benzopinacole"]);
    expect(repairOcrDecimals("Area = 9948 .77144 * Amt + 12. 651786")).toBe("Area = 9948.77144 * Amt + 12.651786");
  });
});

describe("per-PDF chromatographic & statistical analysis (analyzeAllHplcPdfReports)", () => {
  it("produces zero NaN/Infinity across all 2025 and 2024 reports, with valid mass balance, N, Rs, and group Z-scores", () => {
    const reports2025 = analyzeAllHplcPdfReports(sharedBatch2025);
    const summary2025 = summarizeBatchPdfStatistics(reports2025);
    const reports2024 = analyzeAllHplcPdfReports(sharedBatch2024);
    const summary2024 = summarizeBatchPdfStatistics(reports2024);

    expect(collectNonFiniteNumbers({ reports2025, summary2025, reports2024, summary2024 })).toEqual([]);
    expect(summary2025).toMatchObject({ total: 21, valid: 19, excluded: 2, mismatched: 2, primaryProduct: "benzopinacole" });
    expect(summary2024).toMatchObject({ total: 34, valid: 33, excluded: 1, blanks: 1, mismatched: 0, primaryProduct: "benzopinacole" });

    // Area-percent reports carry widthMin -> theoreticalPlates and minResolution are populated on non-blank 2024 reports
    const statsA03 = analyzeHplcPdfReport(sharedBatch2024, reports2024.find((r) => r.fileSampleID === "325B-A03")!.fileID)!;
    expect(statsA03.meanTheoreticalPlates).toBeGreaterThan(2_000);
    expect(statsA03.minResolution).toBeGreaterThan(1);
    expect(statsA03.massBalancePct).toBeGreaterThan(75);
    expect(statsA03.impurityAreaSharePct).toBeGreaterThan(0);

    // Group Z-score and rank populated on multi-replicate groups
    const stats329 = reports2024.find((r) => r.effectiveSampleName === "329A-A04")!;
    const yieldPos = stats329.comparisons.find((c) => c.metric === "yield")!;
    expect(yieldPos.group).toMatchObject({ label: "329A-A", n: 4, rankInGroup: 1 });
    expect(yieldPos.group.zScore).toBeGreaterThan(1.4);

    // Blank ACN report diagnosed cleanly
    const blank = reports2024.find((r) => r.fileSampleID === "ACN")!;
    expect(blank.noPeaks).toBe(true);
    expect(blank.diagnoses.map((d) => d.code)).toContain("blank");
  });

  it("reconstructs finite Gaussian chromatograms and exports CSV and Markdown reports cleanly", () => {
    const all = [...analyzeAllHplcPdfReports(sharedBatch2025), ...analyzeAllHplcPdfReports(sharedBatch2024)];
    for (const item of all) {
      const chrom = reconstructChromatogram(item);
      expect(collectNonFiniteNumbers(chrom)).toEqual([]);
      expect(chrom.tMax).toBeGreaterThanOrEqual(7);
      expect(chrom.trace.length).toBeGreaterThanOrEqual(901);
    }

    const csv = formatPdfStatisticsCsv(analyzeAllHplcPdfReports(sharedBatch2024));
    const lines = csv.trim().split(/\r?\n/);
    expect(lines).toHaveLength(sharedBatch2024.reports.length + 1);
    expect(lines[0]).toContain("物料衡算闭合度 (%)");
    expect(lines[0]).toContain("平均理论塔板数 N");

    const swapReport = analyzeAllHplcPdfReports(sharedBatch2025).find((r) => r.mismatched)!;
    const md = formatSinglePdfReportMarkdown(swapReport);
    expect(md).toContain("## 单 PDF 统计分析");
    expect(md).toContain("编号错位");
  });
});

describe("bundled reference workbook (HPLC_2024与2025_样品统计.xlsx) and natural-language curve studio", () => {
  it("parses both sheets of HPLC_2024与2025_样品统计.xlsx with exact sample counts (92 & 137), 3 compounds, and groups (10 & 15)", async () => {
    const { sheetNames, headingRows, wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    expect(sheetNames).toEqual(["2025秋季光反应统计", "2024秋季光反应统计"]);
    expect(headingRows).toEqual([3, 3]);

    expect(wb2025.samples).toHaveLength(92);
    expect(wb2025.groups).toHaveLength(10);
    expect(wb2025.compounds.map((c) => [c.key, c.role])).toEqual([
      ["benzhydrol", "product"],
      ["benzophenone", "substrate"],
      ["benzopinacole", "product"],
    ]);

    expect(wb2024.samples).toHaveLength(137);
    expect(wb2024.groups).toHaveLength(15);
    expect(wb2024.compounds.map((c) => [c.key, c.role])).toEqual([
      ["benzhydrol", "product"],
      ["benzophenone", "substrate"],
      ["benzopinacole", "product"],
    ]);

    // Verify 325B-A02.PDF & 325B-A03.PDF benzopinacole yields in the 2024 reference sheet
    const pinYield2024 = wb2024.indicators.find((i) => i.metric === "yieldPct")!.series.find((s) => s.compound === "benzopinacole")!;
    const idxA02 = wb2024.samples.findIndex((s) => s.label.toUpperCase() === "325B-A02.PDF");
    const idxA03 = wb2024.samples.findIndex((s) => s.label.toUpperCase() === "325B-A03.PDF");
    expect(pinYield2024.values[idxA02]).toBeCloseTo(78.84, 1);
    expect(pinYield2024.values[idxA03]).toBeCloseTo(78.05, 1);
  });

  it("resolves single-product yield curves vs PDF file number in Chinese and English across batches and workbook sheets", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    for (const ds of [dsBatch2025, dsBatch2024, wb2025, wb2024]) {
      const bh = resolveHplcCurve(ds, parseLocalHplcCurveQuery("生成二苯甲醇的产率随着各个pdf编号的曲线", ds));
      expect(bh).toMatchObject({ chartKind: "line", xAxis: "file", percentage: true });
      expect(bh.series.map((s) => `${s.metric}:${s.compound}`)).toEqual(["yieldPct:benzhydrol"]);

      const pin = resolveHplcCurve(ds, parseLocalHplcCurveQuery("生成四苯基乙二醇产率随各个PDF编号变化的曲线", ds));
      expect(pin).toMatchObject({ chartKind: "line", xAxis: "file", percentage: true });
      expect(pin.series.map((s) => `${s.metric}:${s.compound}`)).toEqual(["yieldPct:benzopinacole"]);

      const en = resolveHplcCurve(ds, parseLocalHplcCurveQuery("Plot benzhydrol yield vs PDF file number with trendline", ds));
      expect(en.spec.showTrendline).toBe(true);
      expect(en.series[0].trend).toBeDefined();
    }
  });

  it("resolves 3-series cross-percentage overlays (both product yields + substrate conversion vs sample ID)", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    for (const ds of [dsBatch2025, dsBatch2024, wb2025, wb2024]) {
      const resolved = resolveHplcCurve(
        ds,
        parseLocalHplcCurveQuery("对比二苯甲醇和苯频哪醇的产率以及底物转化率随样品编号的变化", ds),
      );
      expect(resolved).toMatchObject({
        chartKind: "line",
        xAxis: "sample",
        percentage: true,
        mixedUnits: false,
        yLabel: "百分比 (%)",
      });
      expect(resolved.series.map((s) => `${s.metric}:${s.compound}`)).toEqual([
        "yieldPct:benzhydrol",
        "yieldPct:benzopinacole",
        "conversionPct:benzophenone",
      ]);
    }
  });

  it("resolves grouped bar charts with group means ± SD for prefix families (329A vs 330A, 325B-A vs 329B-A)", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    for (const ds of [dsBatch2025, dsBatch2024, wb2025, wb2024]) {
      const bar = resolveHplcCurve(ds, parseLocalHplcCurveQuery("对比329A和330A组四苯基乙二醇产率柱状图", ds));
      expect(bar).toMatchObject({ chartKind: "bar", xAxis: "group" });
      expect(bar.categories.map((c) => c.label)).toEqual(["329A", "330A"]);
      expect(bar.series[0].counts?.every((n) => n >= 2)).toBe(true);
      expect(bar.series[0].sd?.every((sd) => sd !== undefined && sd >= 0)).toBe(true);

      const subGroupBar = resolveHplcCurve(ds, parseLocalHplcCurveQuery("对比325B-A和329B-A组二苯甲醇产率柱状图", ds));
      expect(subGroupBar.categories.map((c) => c.label)).toEqual(["325B-A", "329B-A"]);
    }
  });

  it("resolves scatter correlation plots with finite linear regression fit (r, R², slope, intercept)", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    for (const ds of [dsBatch2025, dsBatch2024, wb2025, wb2024]) {
      const scatter = resolveHplcCurve(ds, parseLocalHplcCurveQuery("绘制底物转化率与苯频哪醇产率的散点相关性图", ds));
      expect(scatter.chartKind).toBe("scatter");
      expect(scatter.series.map((s) => `${s.metric}:${s.compound}`)).toEqual([
        "conversionPct:benzophenone",
        "yieldPct:benzopinacole",
      ]);
      expect(scatter.scatter?.points.length).toBeGreaterThanOrEqual(5);
      expect(scatter.scatter?.fit).toBeDefined();
      expect(collectNonFiniteNumbers(scatter)).toEqual([]);
    }
  });

  it("honors includeExcluded for substrate HPLC concentration (mg/mL) queries across PDF files", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    const prompt = "查看所有样品二苯甲酮HPLC浓度随PDF文件变化并包含已排除样品";

    const withExcl2025 = resolveHplcCurve(dsBatch2025, parseLocalHplcCurveQuery(prompt, dsBatch2025));
    const withoutExcl2025 = resolveHplcCurve(dsBatch2025, { ...withExcl2025.spec, includeExcluded: false });
    expect(withExcl2025.spec.includeExcluded).toBe(true);
    expect(withExcl2025.xAxis).toBe("file");
    expect(withExcl2025.categories).toHaveLength(21);
    expect(withoutExcl2025.categories).toHaveLength(19);

    for (const ds of [dsBatch2024, wb2025, wb2024]) {
      const res = resolveHplcCurve(ds, parseLocalHplcCurveQuery(prompt, ds));
      expect(res.series.map((s) => `${s.metric}:${s.compound}`)).toEqual(["concentrationMgMl:benzophenone"]);
      expect(res.categories).toHaveLength(ds.samples.length);
    }
  });

  it("executes an 18-prompt bilingual matrix across all 4 datasets with zero NaN/Infinity, ≤8 KB digests, commentary, and CSV export", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    const datasets = [dsBatch2025, dsBatch2024, wb2025, wb2024];
    const prompts = [
      "生成二苯甲醇的产率随着各个pdf编号的曲线",
      "生成四苯基乙二醇产率随各个PDF编号变化的曲线",
      "对比二苯甲醇和苯频哪醇的产率以及底物转化率随样品编号的变化",
      "对比329A和330A组四苯基乙二醇产率柱状图",
      "绘制底物转化率与苯频哪醇产率的散点相关性图",
      "查看所有样品二苯甲酮HPLC浓度随PDF文件变化并包含已排除样品",
      "按实验组比较二苯甲醇和苯频哪醇的产率柱状图",
      "生成二苯甲酮剩余量和转化率随样品编号变化的曲线并显示趋势线",
      "对比325B-A和329B-A组二苯甲醇产率柱状图",
      "绘制二苯甲醇产率与苯频哪醇产率的散点相关性图",
      "生成四苯基乙二醇反应液总质量随PDF报告变化的曲线",
      "产率：二苯甲醇和四苯基乙二醇",
      "二苯甲醇产率和二苯甲酮浓度随样品编号变化",
      "Compare benzhydrol and benzopinacol yields and benzophenone conversion across samples",
      "Bar chart of benzopinacole yield by group for 329A and 330A",
      "Scatter correlation between substrate conversion and benzopinacol yield",
      "Show benzophenone HPLC concentration mg/mL across all PDF files including excluded samples",
      "Compare remaining benzophenone (%) across groups bar chart",
    ];

    for (const ds of datasets) {
      const digest = buildHplcDatasetDigest(ds);
      expect(digest.length).toBeLessThanOrEqual(8_000);
      expect(() => JSON.parse(digest)).not.toThrow();
      expect(suggestHplcCurvePrompts(ds)).toHaveLength(5);

      for (const prompt of prompts) {
        const spec = parseLocalHplcCurveQuery(prompt, ds);
        const resolved = resolveHplcCurve(ds, spec);
        const commentary = buildLocalHplcCommentary(resolved);
        const csv = hplcCurveToCsv(resolved);
        expect(collectNonFiniteNumbers({ resolved, commentary })).toEqual([]);
        expect(resolved.series.length).toBeGreaterThanOrEqual(1);
        expect(resolved.categories.length).toBeGreaterThanOrEqual(1);
        expect(commentary.headline.length).toBeGreaterThan(0);
        expect(csv.trim().split(/\r?\n/)).toHaveLength(resolved.categories.length + 1);
      }
    }
  });

  it("normalizes simulated DeepSeek JSON responses (markdown fences, DSML tags, trailing commas) and rejects hallucinated metrics", async () => {
    const { wb2025, wb2024 } = await loadBundledWorkbookDatasets();
    const rawResponses = [
      `\`\`\`json
      {
        "spec": {
          "title": "双产物产率与转化率总览",
          "chartKind": "line",
          "xAxis": "file",
          "series": [
            { "metric": "yieldPct", "compound": "二苯甲醇" },
            { "metric": "产率", "compound": "benzopinacole" },
            { "metric": "conversionPct", "compound": "二苯甲酮" }
          ],
          "showTrendline": true
        },
        "commentary": {
          "headline": "苯频哪醇为主产物",
          "findings": ["产率整体高于二苯甲醇"],
          "anomalies": [],
          "limitations": []
        }
      }
      \`\`\``,
      `<｜DSML｜invoke>
      {
        "chartKind": "bar",
        "x": "group",
        "groups": ["329A", "330A"],
        "series": [{ "indicator": "产率 (%)", "analyte": "四苯基乙二醇", "label": "苯频哪醇产率" }],
        "headline": "329A 与 330A 组对比",
      }`,
      `{
        "plan": {
          "type": "scatter",
          "metrics": [
            { "field": "conversion", "substance": "benzophenone" },
            { "field": "yield", "substance": "benzopinacol" }
          ]
        },
        "summary": "转化率与频哪醇产率散点回归"
      }`,
      `{
        "spec": {
          "chartKind": "line",
          "xAxis": "file",
          "includeExcluded": true,
          "series": [{ "metric": "concentrationMgMl", "compound": "benzophenone" }]
        }
      }`,
    ];

    for (const ds of [dsBatch2025, dsBatch2024, wb2025, wb2024]) {
      for (const raw of rawResponses) {
        const plan = validateAndNormalizeCurvePlan(raw, ds);
        const resolved = resolveHplcCurve(ds, plan.spec);
        expect(collectNonFiniteNumbers(resolved)).toEqual([]);
        expect(resolved.series.length).toBeGreaterThanOrEqual(1);
        expect(plan.commentary.headline.length).toBeGreaterThan(0);
      }
    }

    expect(() =>
      validateAndNormalizeCurvePlan(
        `{"spec":{"series":[{"metric":"nonexistentMetricXyz","compound":"unobtainium"}]}}`,
        dsBatch2025,
      ),
    ).toThrow(/不存在/);
  });
});
