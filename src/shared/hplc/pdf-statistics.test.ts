import { describe, expect, it } from "vitest";
import { analyzeHplc } from "./analysis.js";
import {
  analyzeAllHplcPdfReports, analyzeHplcPdfReport, describeValues, formatPdfStatisticsCsv, formatSinglePdfReportMarkdown,
  gaussianSum, inferHplcGroupPrefix, peakResolution, reconstructChromatogram, summarizeBatchPdfStatistics, theoreticalPlates,
} from "./pdf-statistics.js";
import { defaultHplcConfig, type HplcAnalyte, type HplcBatch, type HplcCurve, type HplcPeak, type HplcReport } from "./types.js";

// 底物 S（MW 100）RT 3.0；产物 P（MW 200，0.5 mol / mol 底物，如苯频哪醇）RT 4.0。
// 曲线：area = 100 × c，稀释 10 倍，反应体积 1 mL，初始 0.1 mmol
// ⇒ 剩余率 = area_S %，产率 = area_P %，物料衡算 = area_S + area_P %。
const analytes: HplcAnalyte[] = [
  { id: "s", name: "S", role: "substrate", retentionMin: 3, molecularWeight: 100 },
  { id: "p", name: "P", role: "product", retentionMin: 4, molecularWeight: 200, productPerSubstrate: 0.5 },
];
const curve = (id: string, compound: string): HplcCurve => ({
  id, compound, source: "standard", method: "fitted", review: "reviewed", slope: 100, intercept: 0, correlation: 0.9999,
  rangeMgMl: [0, 1], points: [],
});

let counter = 0;
function makeReport(name: string, sArea: number | undefined, pArea: number | undefined, options: {
  extra?: Omit<HplcPeak, "id" | "number">[]; file?: string; noPeaks?: boolean; sRT?: number;
} = {}): HplcReport {
  const peaks: Omit<HplcPeak, "id" | "number">[] = [];
  if (sArea !== undefined) peaks.push({ retentionMin: options.sRT ?? 3.01, area: sArea, widthMin: 0.06, height: 40 });
  if (pArea !== undefined) peaks.push({ retentionMin: 4.02, area: pArea, widthMin: 0.08, height: 60 });
  peaks.push(...(options.extra ?? []));
  const id = "r" + ++counter;
  const file = options.file ?? name;
  return {
    id, fileID: "f-" + id, path: "batch/" + file + ".pdf", format: "area-percent", sampleName: name,
    mismatched: file !== name, noPeaks: options.noPeaks,
    peaks: options.noPeaks ? [] : peaks.map((peak, index) => ({ ...peak, id: id + "-p" + index, number: index + 1 })),
  };
}

function makeBatch(reports: HplcReport[], mutate?: (config: ReturnType<typeof defaultHplcConfig>) => void): HplcBatch {
  const config = defaultHplcConfig(analytes);
  config.reaction = { initialMmol: 0.1, dilutionFactor: 10, volumeMl: 1 };
  mutate?.(config);
  const curves = [curve("cs", "S"), curve("cp", "P")];
  return {
    schema: 1, id: "b", name: "test", createdAt: "2026-01-01", revision: 1, files: [], reports, curves, references: [],
    config, importWarnings: [], analysis: analyzeHplc(reports, curves, config), audit: [],
  };
}

describe("formula helpers", () => {
  it("computes plate numbers, resolution and descriptive statistics", () => {
    expect(theoreticalPlates(3, 0.06)).toBeCloseTo(16 * 50 ** 2);
    expect(theoreticalPlates(3, 0)).toBeUndefined();
    expect(peakResolution({ retentionMin: 3, widthMin: 0.1 }, { retentionMin: 3.3, widthMin: 0.2 })).toBeCloseTo(2);
    expect(peakResolution({ retentionMin: 3 }, { retentionMin: 3.3, widthMin: 0.2 })).toBeUndefined();
    const stats = describeValues([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(stats.mean).toBe(5);
    expect(stats.sd).toBeCloseTo(2.138, 3);
    expect(stats.rsdPct).toBeCloseTo(42.76, 1);
    expect(describeValues([])).toEqual({ n: 0 });
  });

  it("infers experimental group prefixes from sample names", () => {
    expect(inferHplcGroupPrefix("325B-A-1")).toBe("325B-A");
    expect(inferHplcGroupPrefix("325B-A-12")).toBe("325B-A");
    expect(inferHplcGroupPrefix("S12")).toBe("S");
    expect(inferHplcGroupPrefix("blank")).toBe("blank");
    expect(inferHplcGroupPrefix("A_2(3)")).toBe("A_2");
  });
});

describe("per-PDF statistical report", () => {
  it("builds identity, peak, quantitation and mass balance metrics", () => {
    const report = makeReport("325B-A-1", 30, 60, { extra: [{ retentionMin: 5.5, area: 10, widthMin: 0.1 }] });
    const batch = makeBatch([report]);
    const stats = analyzeHplcPdfReport(batch, report.fileID)!;
    expect(stats).toBeDefined();
    expect(analyzeHplcPdfReport(batch, report.id)).toBe(stats);
    expect(stats).toMatchObject({
      fileName: "325B-A-1.pdf", fileSampleID: "325B-A-1", internalSampleName: "325B-A-1", effectiveSampleName: "325B-A-1",
      group: "325B-A", groupInferred: true, mismatched: false, excluded: false, peakCount: 3, matchedPeakCount: 2, unidentifiedPeakCount: 1,
      primaryProduct: "P",
    });
    expect(stats.totalArea).toBe(100);
    expect(stats.totalHeight).toBe(100);
    expect(stats.retentionSpanMin).toEqual([3.01, 5.5]);
    expect(stats.dominantPeak).toMatchObject({ retentionMin: 4.02, area: 60, areaSharePct: 60, compound: "P" });
    expect(stats.matchedAreaSharePct).toBeCloseTo(90);
    expect(stats.impurityAreaSharePct).toBeCloseTo(10);

    const [s, p, x] = stats.peaks;
    expect(s.matchedAnalyte).toBe("S");
    expect(s.rtDeltaMin).toBeCloseTo(0.01);
    expect(s.theoreticalPlates).toBeCloseTo(16 * (3.01 / 0.06) ** 2);
    expect(s.resolutionFromPrev).toBeUndefined();
    expect(p.resolutionFromPrev).toBeCloseTo(2 * (4.02 - 3.01) / (0.06 + 0.08));
    expect(x.matchedAnalyte).toBeUndefined();
    expect(stats.minResolution).toBeCloseTo(Math.min(2 * 1.01 / 0.14, 2 * 1.48 / 0.18));

    const substrate = stats.analytes.find((item) => item.role === "substrate")!;
    const product = stats.analytes.find((item) => item.role === "product")!;
    expect(substrate).toMatchObject({ state: "matched", targetRetentionMin: 3 });
    expect(substrate.concentrationMgMl).toBeCloseTo(0.3);
    expect(substrate.remainingPct).toBeCloseTo(30);
    expect(product.yieldPct).toBeCloseTo(60);
    expect(product.equivalentMmol).toBeCloseTo(0.06);
    expect(product.amountMmol).toBeCloseTo(0.03);
    expect(product.selectivityPct).toBeCloseTo(60 / 70 * 100);
    expect(stats.conversionPct).toBeCloseTo(70);
    // (0.03 剩余 + 0.06 产物当量) / 0.1 = 90 %
    expect(stats.massBalancePct).toBeCloseTo(90);
    expect(stats.primaryYieldPct).toBeCloseTo(60);
    expect(stats.qcLevel).toBe("ok");
    expect(stats.diagnoses).toEqual([expect.objectContaining({ level: "ok", code: "ok" })]);
  });

  it("uses an explicitly assigned group over the inferred prefix", () => {
    const report = makeReport("X-1", 30, 60);
    const batch = makeBatch([report], (config) => { config.groupRules = [{ prefix: "X", group: "光照 4h" }]; });
    expect(analyzeHplcPdfReport(batch, report.id)).toMatchObject({ group: "光照 4h", groupInferred: false });
  });

  it("diagnoses evaporation, calibration exceedance and low mass balance", () => {
    const high = makeReport("E-1", 20, 110);
    const low = makeReport("L-1", 10, 20);
    const batch = makeBatch([high, low]);
    const highStats = analyzeHplcPdfReport(batch, high.id)!;
    expect(highStats.massBalancePct).toBeCloseTo(130);
    const codes = highStats.diagnoses.map((item) => item.code);
    expect(codes).toEqual(expect.arrayContaining(["evaporation", "outside-calibration"]));
    expect(highStats.diagnoses.find((item) => item.code === "evaporation")!.detail).toContain("乙腈");
    expect(highStats.analytes.find((item) => item.role === "product")!.outsideCalibration).toBe(true);
    expect(highStats.qcLevel).toBe("warning");

    const lowStats = analyzeHplcPdfReport(batch, low.id)!;
    expect(lowStats.massBalancePct).toBeCloseTo(30);
    expect(lowStats.diagnoses.map((item) => item.code)).toContain("low-mass-balance");
  });

  it("treats a not-detected substrate as fully consumed in mass balance", () => {
    const report = makeReport("C-1", undefined, 95);
    const stats = analyzeHplcPdfReport(makeBatch([report]), report.id)!;
    expect(stats.analytes.find((item) => item.role === "substrate")!.state).toBe("not-detected");
    expect(stats.massBalancePct).toBeCloseTo(95);
  });

  it("flags high impurity share, RT drift and poor resolution", () => {
    const report = makeReport("I-1", 30, 40, {
      sRT: 3.08, extra: [{ retentionMin: 3.15, area: 80, widthMin: 0.1 }, { retentionMin: 6, area: 20, widthMin: 0.1 }],
    });
    const stats = analyzeHplcPdfReport(makeBatch([report]), report.id)!;
    expect(stats.impurityAreaSharePct).toBeCloseTo(100 / 170 * 100);
    const codes = stats.diagnoses.map((item) => item.code);
    expect(codes).toEqual(expect.arrayContaining(["high-impurity", "rt-drift", "low-resolution"]));
    expect(stats.diagnoses.find((item) => item.code === "rt-drift")!.level).toBe("info");
  });

  it("reports filename / Sample Name mismatches and blanks", () => {
    const mismatch = makeReport("M-1", 30, 60, { file: "M-2" });
    const blank = makeReport("Blank-1", undefined, undefined, { noPeaks: true });
    const batch = makeBatch([mismatch, blank]);
    const m = analyzeHplcPdfReport(batch, mismatch.id)!;
    expect(m.mismatched).toBe(true);
    expect(m.excluded).toBe(true);
    expect(m.qcLevel).toBe("error");
    expect(m.diagnoses[0]).toMatchObject({ code: "name-mismatch", title: "编号错位" });
    expect(m.diagnoses[0].detail).toContain("M-2");

    const b = analyzeHplcPdfReport(batch, blank.id)!;
    expect(b.noPeaks).toBe(true);
    expect(b.peakCount).toBe(0);
    expect(b.totalArea).toBeUndefined();
    expect(b.massBalancePct).toBeUndefined();
    expect(b.diagnoses.map((item) => item.code)).toContain("blank");

    const confirmed = makeBatch([mismatch], (config) => { config.reviews[mismatch.id] = { identityConfirmed: true }; });
    const c = analyzeHplcPdfReport(confirmed, mismatch.id)!;
    expect(c.excluded).toBe(false);
    expect(c.diagnoses.find((item) => item.code === "name-mismatch-reviewed")!.level).toBe("info");
  });

  it("positions each PDF within its group and the whole batch", () => {
    const groupB = [50, 50, 50, 50, 50, 80].map((pArea, i) => makeReport(`B-${i + 1}`, 30, pArea));
    const groupA = [60, 62, 58].map((pArea, i) => makeReport(`A-${i + 1}`, 30, pArea));
    const batch = makeBatch([...groupA, ...groupB]);
    const all = analyzeAllHplcPdfReports(batch);
    expect(all).toHaveLength(9);
    expect(analyzeAllHplcPdfReports(batch)).toBe(all);

    const outlier = all.find((item) => item.effectiveSampleName === "B-6")!;
    const yieldPosition = outlier.comparisons.find((item) => item.metric === "yield")!;
    expect(yieldPosition.value).toBeCloseTo(80);
    expect(yieldPosition.group).toMatchObject({ label: "B", n: 6, rankInGroup: 1 });
    expect(yieldPosition.group.mean).toBeCloseTo(55);
    expect(yieldPosition.group.sd).toBeCloseTo(Math.sqrt(150));
    expect(yieldPosition.group.zScore).toBeCloseTo(25 / Math.sqrt(150));
    expect(yieldPosition.group.rsdPct).toBeCloseTo(Math.sqrt(150) / 55 * 100);
    expect(yieldPosition.batch.n).toBe(9);
    expect(yieldPosition.batch.percentile).toBeCloseTo(8.5 / 9 * 100);
    expect(outlier.diagnoses.map((item) => item.code)).toContain("group-outlier-yield");

    const a2 = all.find((item) => item.effectiveSampleName === "A-2")!.comparisons.find((item) => item.metric === "yield")!;
    expect(a2.group).toMatchObject({ n: 3, rankInGroup: 1 });
    expect(a2.group.zScore).toBeCloseTo(1);

    const summary = summarizeBatchPdfStatistics(all);
    expect(summary).toMatchObject({ total: 9, valid: 9, excluded: 0, outliers: 1, primaryProduct: "P", blanks: 0, mismatched: 0 });
    expect(summary.quantifiedOk).toBe(8);
    expect(summary.anomalies).toBe(1);
    expect(summary.meanPrimaryYieldPct).toBeCloseTo((60 + 62 + 58 + 50 * 5 + 80) / 9);
    expect(summary.groups.map((group) => group.group)).toEqual(["A", "B"]);
    expect(summary.groups[1]).toMatchObject({ n: 6, anomalies: 1 });
  });

  it("excludes excluded PDFs from statistical populations but still scores them", () => {
    const reports = [40, 50, 60].map((pArea, i) => makeReport(`G-${i + 1}`, 20, pArea));
    const batch = makeBatch(reports, (config) => { config.reviews[reports[2].id] = { excluded: true }; });
    const excluded = analyzeHplcPdfReport(batch, reports[2].id)!;
    expect(excluded.excluded).toBe(true);
    const position = excluded.comparisons.find((item) => item.metric === "yield")!;
    expect(position.group.n).toBe(2);
    expect(position.group.mean).toBeCloseTo(45);
    expect(position.group.zScore).toBeCloseTo(15 / Math.sqrt(50));
    expect(excluded.diagnoses.map((item) => item.code)).toContain("excluded");
  });

  it("returns undefined for unknown IDs and handles batches without analysis or analytes", () => {
    const report = makeReport("N-1", 30, 60);
    const batch = makeBatch([report], (config) => { config.analytes = []; });
    expect(analyzeHplcPdfReport(batch, "missing")).toBeUndefined();
    const stats = analyzeHplcPdfReport(batch, report.id)!;
    expect(stats.matchedAreaSharePct).toBeUndefined();
    expect(stats.impurityAreaSharePct).toBeUndefined();
    expect(stats.primaryProduct).toBeUndefined();
    const raw = { ...batch, analysis: { results: [], warnings: [] } };
    const fallback = analyzeHplcPdfReport(raw, report.id)!;
    expect(fallback.group).toBe("N");
    expect(fallback.analytes).toEqual([]);
  });
});

describe("chromatogram reconstruction and exports", () => {
  it("reconstructs Gaussian peaks with fallback width and estimated heights", () => {
    const report = makeReport("R-1", 30, 60, { extra: [{ retentionMin: 8, area: 12 }] });
    const stats = analyzeHplcPdfReport(makeBatch([report]), report.id)!;
    const chromatogram = reconstructChromatogram(stats);
    expect(chromatogram.tMax).toBeCloseTo(8.6);
    expect(chromatogram.heightEstimated).toBe(true);
    const unknown = chromatogram.peaks.find((peak) => peak.kind === "unidentified")!;
    expect(unknown.sigmaMin).toBe(0.035);
    expect(unknown.height).toBeCloseTo(12 / (0.035 * 60 * Math.sqrt(2 * Math.PI)));
    const product = chromatogram.peaks.find((peak) => peak.kind === "product")!;
    expect(product.sigmaMin).toBeCloseTo(0.08 / 2.355);
    expect(gaussianSum(chromatogram.peaks, 4.02)).toBeCloseTo(60, 3);
    expect(chromatogram.trace.some(([t]) => t === 4.02)).toBe(true);
    expect(chromatogram.yMax).toBeGreaterThanOrEqual(60);
    expect(reconstructChromatogram({ peaks: [] }).tMax).toBe(7);
  });

  it("formats CSV and Markdown summaries", () => {
    const reports = [makeReport("A-1", 30, 60), makeReport("A-2", 25, 65, { file: "A,2" })];
    const all = analyzeAllHplcPdfReports(makeBatch(reports));
    const csv = formatPdfStatisticsCsv(all);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("物料衡算闭合度 (%)");
    expect(lines[0]).toContain("P 产率 (%)");
    expect(lines[0]).toContain("S 剩余率 (%)");
    expect(lines[2]).toContain('"A,2.pdf"');
    expect(lines[1].startsWith("A-1.pdf,A-1,A-1,A-1,A,否,否")).toBe(true);

    const markdown = formatSinglePdfReportMarkdown(all[0]);
    expect(markdown).toContain("## 单 PDF 统计分析：A-1.pdf");
    expect(markdown).toContain("物料衡算闭合度 90%");
    expect(markdown).toContain("| P | 产物 |");
    expect(markdown).toContain("### 诊断结论");
  });
});
