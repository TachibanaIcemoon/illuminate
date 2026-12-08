import * as XLSX from "xlsx";
import { groupStatistics, HPLC_TOTAL_PEAKS, hplcMetricLabels, type HplcMetric } from "../src/shared/hplc/analysis.js";
import { hplcSampleStatistics } from "../src/shared/hplc/statistics.js";
import { compoundKey, type HplcBatch, type HplcReport } from "../src/shared/hplc/types.js";

type Cell = string | number | boolean | undefined;
type Rows = Cell[][];
type Table = { header: string[]; rows: Rows };

function reportIndex(batch: HplcBatch) {
  return new Map(batch.reports.map((report) => [report.id, report]));
}

function resultsTable(batches: readonly HplcBatch[]): Table {
  const header = ["Batch", "Batch ID", "Revision", "Sample", "Reported Sample Name", "Group", "Excluded from Statistics",
    "Original File", "File ID", "Compound", "Role", "Match", "Peak ID", "RT (min)", "Peak Area", "Reported (mg/mL)",
    "Recalculated (mg/mL)", "Difference (mg/mL)", "Used (mg/mL)", "Reaction Concentration (mg/mL)", "Mass (mg)", "mmol",
    "Substrate Equiv. (mmol)", "Yield (%)", "Selectivity (%)", "Initial (mmol)", "Dilution Factor", "Remaining (mmol)",
    "Remaining (%)", "Consumed (mmol)", "Conversion (%)", "Curve Version", "Total Peak Area"];
  const rows: Rows = [];
  for (const batch of batches) {
    const reports = reportIndex(batch);
    for (const result of batch.analysis.results) {
      const common = [batch.name, batch.id, batch.revision, result.sample, reports.get(result.id)?.sampleName, result.group,
        result.excluded, result.path, result.fileID];
      const sample = [result.initialMmol, result.dilutionFactor, result.remainingMmol, result.remainingPct, result.consumedMmol, result.conversionPct];
      if (!result.measurements.length) rows.push([...common, ...Array<Cell>(16).fill(undefined), ...sample, undefined, result.totalPeakArea]);
      for (const item of result.measurements) rows.push([...common, item.compound, item.role, item.state, item.peakID, item.retentionMin,
        item.area, item.reportedMgMl, item.calculatedMgMl, item.differenceMgMl, item.concentrationMgMl, item.reactionConcentrationMgMl,
        item.massMg, item.amountMmol, item.equivalentMmol, item.yieldPct, item.selectivityPct, ...sample, item.curveID, result.totalPeakArea]);
    }
  }
  return { header, rows };
}

function overviewTable(batches: readonly HplcBatch[]): Table {
  const header = ["Kind", "Batch", "Batch ID", "Revision", "Item / Path", "State", "Format / Event", "Bytes", "SHA-256",
    "File ID", "Date Time", "Detail", "Audit Key", "Before", "After"];
  const rows: Rows = [];
  for (const batch of batches) {
    rows.push(["Batch", batch.name, batch.id, batch.revision, batch.reports.length + " reports", undefined, undefined, undefined, undefined,
      undefined, batch.createdAt, batch.analysis.warnings.length + " QC records"]);
    for (const file of batch.files) {
      rows.push(["Original", batch.name, batch.id, batch.revision, file.path, file.state, file.format, file.bytes, file.sha256, file.id, undefined, file.detail]);
    }
    for (const audit of batch.audit) {
      const base = ["Audit", batch.name, batch.id, batch.revision, undefined, undefined, audit.operation, undefined, undefined, undefined,
        audit.at, audit.detail];
      if (!audit.changes || !Object.keys(audit.changes).length) rows.push(base);
      else for (const [key, diff] of Object.entries(audit.changes)) rows.push([...base, key, json(diff.before), json(diff.after)]);
    }
  }
  return { header, rows };
}

const json = (value: unknown): string | undefined => value === undefined ? undefined : JSON.stringify(value);

function peakTable(batches: readonly HplcBatch[]): Table {
  const header = ["Batch", "Batch ID", "Sample", "Source File", "File ID", "Format", "Injection Date", "Injection Volume (µL)", "Wavelength (nm)",
    "Peak", "State", "RT (min)", "Type", "Width (min)", "Area", "Height", "Area (%)", "Amount/Area", "Reported Amount",
    "Amount Unit", "Concentration (mg/mL)", "Compound", "Page", "Original Line"];
  const rows: Rows = [];
  for (const batch of batches) {
    const identity = new Map(batch.analysis.results.map((result) => [result.id, result.sample]));
    const start = (report: HplcReport) => [batch.name, batch.id, identity.get(report.id), report.path, report.fileID,
      report.format, report.injectionDate, report.injectionVolumeUl];
    for (const report of batch.reports) {
      for (const peak of report.peaks) rows.push([...start(report), peak.wavelengthNm ?? report.wavelengthNm, peak.number, "integrated",
        peak.retentionMin, peak.type, peak.widthMin, peak.area, peak.height, peak.areaPercent, peak.amountPerArea, peak.reportedAmount,
        peak.reportedAmountUnit, peak.amountMgMl, peak.compound, peak.page, peak.line]);
      for (const absent of report.notDetected ?? []) rows.push([...start(report), report.wavelengthNm, undefined, "not-detected",
        absent.retentionMin, ...Array<Cell>(9).fill(undefined), absent.compound, absent.page, absent.line]);
      if (!report.peaks.length && !report.notDetected?.length) rows.push([...start(report), report.wavelengthNm, undefined,
        report.noPeaks ? "no-peaks" : "incomplete"]);
    }
  }
  return { header, rows };
}

function calibrationTable(batches: readonly HplcBatch[]): Table {
  const header = ["Batch", "Batch ID", "Version", "Compound", "Source", "File ID", "Report ID", "Method", "Review", "RT (min)",
    "Slope m", "Intercept b", "Correlation r", "R²", "Residual SD", "Range Min (mg/mL)", "Range Max (mg/mL)",
    "Level (mg/mL)", "Measured Area", "Residual", "Reports Using Curve"];
  const rows: Rows = [];
  for (const batch of batches) for (const curve of batch.curves) {
    const line = [batch.name, batch.id, curve.id, curve.compound, curve.source, curve.fileID, curve.reportID, curve.method, curve.review,
      curve.retentionMin, curve.slope, curve.intercept, curve.correlation, curve.r2, curve.residualSD, ...curve.rangeMgMl ?? [undefined, undefined]];
    const using = curve.reportIDs?.length ?? (curve.reportID ? 1 : undefined);
    if (!curve.points.length) rows.push([...line, undefined, undefined, undefined, using]);
    else for (const point of curve.points) rows.push([...line, point.concentrationMgMl, point.area, point.residual, using]);
  }
  return { header, rows };
}

function parametersTable(batches: readonly HplcBatch[]): Table {
  const header = ["Batch", "Batch ID", "Revision", "Kind", "Parameter or Analyte", "Value or Role", "RT (min)", "MW (g/mol)",
    "Product/Substrate (mol/mol)", "Curve", "RT Window (min)"];
  const rows: Rows = [];
  for (const batch of batches) {
    const prefix = [batch.name, batch.id, batch.revision];
    const { analytes, reaction, toleranceMin, minCorrelation, groupRules, reviews } = batch.config;
    rows.push([...prefix, "Matching", "Tolerance (min)", toleranceMin], [...prefix, "QC", "Minimum Correlation", minCorrelation]);
    for (const key of ["initialMassMg", "initialMmol", "volumeMl", "dilutionFactor", "sampleVolumeUl", "solventVolumeUl", "conditionNotes"] as const) {
      rows.push([...prefix, "Reaction", key, reaction[key]]);
    }
    for (const item of analytes) rows.push([...prefix, "Analyte", item.name, item.role, item.retentionMin, item.molecularWeight,
      item.productPerSubstrate, item.curveID, item.toleranceMin]);
    for (const { prefix: startsWith, group } of groupRules) rows.push([...prefix, "Group rule", startsWith, group]);
    for (const [id, review] of Object.entries(reviews)) {
      rows.push([...prefix, "Manual review", id, json(review)]);
    }
  }
  return { header, rows };
}

function statsTable(batches: readonly HplcBatch[]): Table {
  const header = ["Scope", "Batch / ID", "Group", "Metric", "Compound", "n", "Mean", "Sample SD"];
  const rows: Rows = [];
  const byBatch = batches.map((batch) => ({ name: batch.name, id: batch.id, results: batch.analysis.results, compounds: batch.config.analytes }));
  const scopes = [
    ...byBatch.map((batch) => ({ label: batch.name + " [" + batch.id + "]", inputs: [batch], key: "group" as const })),
    { label: "Selected batches", inputs: byBatch.map((batch) => ({ ...batch, name: batch.name + " [" + batch.id + "]" })), key: "batch" as const },
  ];
  for (const { label, inputs, key } of scopes) {
    const compounds = [...new Map(inputs.flatMap((input) => input.compounds.map((item) => [compoundKey(item.name), item.name] as const))).values()];
    for (const metric of Object.keys(hplcMetricLabels) as HplcMetric[]) {
      for (const compound of metric === "conversion" || metric === "remaining" ? [""] : metric === "area" ? [HPLC_TOTAL_PEAKS, ...compounds] : compounds) {
        for (const stat of groupStatistics(inputs, metric, compound, key)) {
          rows.push([key, label, stat.label, hplcMetricLabels[metric], compound === HPLC_TOTAL_PEAKS ? "Total peak area" : compound, stat.n, stat.mean, stat.sd]);
        }
      }
    }
  }
  return { header, rows };
}

function qcTable(batches: readonly HplcBatch[]): Table {
  const header = ["Batch", "Batch ID", "Revision", "Code", "Severity", "Sample", "File", "Reason", "Recommended Action"];
  const rows = batches.flatMap((batch) => batch.analysis.warnings.map((warning) => [batch.name, batch.id, batch.revision,
    warning.code, warning.severity, warning.sample, warning.file, warning.reason, warning.action]));
  return { header, rows };
}

/**
 * 样品统计表 reproduces the photoreaction statistics workbook layout:
 * row 1 — A1 reaction-condition note merged across the table;
 * row 2 — A2 batch note (or 编号 merged A2:A3), compound group titles merged over their columns, 样品与报告核对;
 * row 3 — 编号 and the per-compound subheadings (HPLC (mg/mL) · 折算为反应液里总质量 · 产率（%）/ 剩余量（%）+ 转化率 (%)).
 */
function statisticsWorksheet(batches: readonly HplcBatch[]): XLSX.WorkSheet {
  const { leading, compounds, headers, formats, rows, notes, batchNote } = hplcSampleStatistics(batches);
  const upper: Cell[] = [batchNote || leading[0], ...compounds.flatMap((group) => group.headers.map((_, index) => index === 0 ? group.title : undefined))];
  upper[upper.length] = "样品与报告核对";
  const sheet = XLSX.utils.aoa_to_sheet([
    [notes || "HPLC 样品统计表"],
    upper, headers, ...rows.map((row) => row.values),
  ]);
  let firstTrailing = 1;
  const groupMerges: XLSX.Range[] = [];
  for (const group of compounds) {
    if (group.headers.length > 1) groupMerges.push({
      s: { r: 1, c: firstTrailing }, e: { r: 1, c: firstTrailing + group.headers.length - 1 },
    });
    firstTrailing += group.headers.length;
  }
  sheet["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: headers.length - 1 } },
    ...(batchNote ? [] : [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }]),
    ...groupMerges,
    ...(firstTrailing < headers.length - 1 ? [{ s: { r: 1, c: firstTrailing }, e: { r: 1, c: headers.length - 1 } }] : []),
  ];
  const noteCell = sheet["A1"];
  if (noteCell) noteCell.s = { alignment: { wrapText: true, vertical: "top" } };
  sheet["!rows"] = [{ hpt: notes && notes.length > 80 ? 48 : 27 }, { hpt: batchNote ? 36 : 22 }, { hpt: 30 }];
  sheet["!cols"] = headers.map((label, index) => ({ wch: index === 0 ? 20
    : label === "来源文件" ? 58 : label === "定量及质量提示" ? 50 : label === "批次" ? 36
      : Math.max(14, label.length * 1.6 + 3) }));
  sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 2, c: 0 }, { r: rows.length + 2, c: headers.length - 1 }) };
  for (let index = 0; index < rows.length; index++) {
    for (let column = 1; column < headers.length; column++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: index + 3, c: column })];
      if (cell?.t !== "n") continue;
      const digits = formats[column]?.digits ?? 4;
      cell.z = digits ? "0." + "0".repeat(digits) : "0";
    }
  }
  return sheet;
}

export function hplcXlsx(batches: readonly HplcBatch[]): Uint8Array {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, statisticsWorksheet(batches), "样品统计表");
  const tabs = {
    Overview: overviewTable(batches), "Sample Results": resultsTable(batches), "Peak Data": peakTable(batches),
    Calibration: calibrationTable(batches), "Reaction Parameters": parametersTable(batches),
    "Group Statistics": statsTable(batches), "QC Warnings": qcTable(batches),
  };
  for (const [name, { header, rows }] of Object.entries(tabs)) {
    const sheet = XLSX.utils.aoa_to_sheet([header, ...rows], { dense: true });
    sheet["!cols"] = header.map((value, column) => ({
      wch: Math.min(58, Math.max(value.length + 3, 11, ...rows.slice(0, 80).map((row) => String(row[column] ?? "").length))),
    }));
    sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: rows.length, c: header.length - 1 }) };
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx", compression: true }) as Uint8Array;
}

function csvCell(value: Cell): string {
  let text = String(value ?? "");
  if (typeof value === "string" && /^(?:[\t\r\n]|[\s\uFEFF]*[=+\-@])/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function hplcCsv(batches: readonly HplcBatch[]): Uint8Array {
  const { header, rows } = resultsTable(batches);
  return Buffer.from("\uFEFF" + [header, ...rows].map((row) => header.map((_, i) => csvCell(row[i])).join(",")).join("\r\n") + "\r\n", "utf8");
}

const html = (value: Cell) => String(value ?? "—").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const format = (value: number | undefined) => value === undefined ? "—" : Number(value.toPrecision(7)).toString();

export function hplcReportHtml(batches: readonly HplcBatch[]): string {
  const table = (header: Cell[], rows: Rows) =>
    "<table><thead><tr>" + header.map((cell) => "<th>" + html(cell) + "</th>").join("") + "</tr></thead><tbody>" +
    rows.map((row) => "<tr>" + row.map((cell) => "<td>" + html(cell) + "</td>").join("") + "</tr>").join("") + "</tbody></table>";
  const sections = batches.map((batch) => {
    const qc = new Map<string, number>();
    for (const warning of batch.analysis.warnings) qc.set(warning.code, (qc.get(warning.code) ?? 0) + 1);
    const verify = new Set(batch.analysis.warnings.filter((warning) => [
      "negative-concentration", "outside-calibration", "mass-balance", "concentration-disagreement", "low-correlation",
    ].includes(warning.code)).map((warning) => warning.file));
    const results = batch.analysis.results.flatMap((sample) => {
      const identity = [sample.sample, sample.group, sample.excluded ? "已排除" : verify.has(sample.path) ? "纳入 · 待复核" : "纳入"];
      const sampleAmounts = [format(sample.remainingPct), format(sample.conversionPct)];
      if (!sample.measurements.length) return [[...identity, "—", "—", "—", "—", "—", "—", ...sampleAmounts]];
      return sample.measurements.map((item) => [...identity, item.compound,
        { matched: "已匹配", "not-detected": "未检出", review: "待复核" }[item.state], format(item.concentrationMgMl),
        format(item.massMg), format(item.yieldPct), format(item.selectivityPct), ...sampleAmounts]);
    });
    const important = batch.analysis.warnings.filter((warning) => warning.severity === "error");
    return '<section><h2>' + html(batch.name) + '</h2><p class="meta">' + html(batch.id) + ' · 修订 ' + batch.revision +
      ' · 样品报告 ' + batch.reports.length + ' · 来源条目 ' + batch.files.length + '</p><h3>样品定量</h3>' +
      (results.length ? table(["样品", "组别", "统计", "化合物", "匹配", "进样 mg/mL", "反应液 mg", "产率 %", "选择性 %", "底物剩余 %", "转化率 %"], results)
        : "<p>本批暂无样品结果。</p>") +
      (qc.size ? "<h3>质量控制</h3><p>" + [...qc].map(([code, count]) => html(code) + " × " + count).join(" · ") + "</p>" : "") +
      (important.length ? table(["样品", "文件", "原因", "处理方式"], important.map((warning) =>
        [warning.sample, warning.file, warning.reason, warning.action])) : "") + "</section>";
  });
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<style>@page{size:A4 landscape;margin:13mm}*{box-sizing:border-box}body{font:11px "Microsoft YaHei UI","Segoe UI",sans-serif;color:#152c46}' +
    'h1{font-size:25px;margin:0 0 9px}h2{font-size:17px;margin:0;overflow-wrap:anywhere}h3{font-size:12px;margin:12px 0 4px}' +
    'p{margin:4px 0 7px;overflow-wrap:anywhere}.meta{color:#45617e}section+section{break-before:page}' +
    'table{border-collapse:collapse;width:100%;table-layout:fixed}thead{display:table-header-group}tr{break-inside:avoid}' +
    'th,td{text-align:left;padding:5px;border-bottom:1px solid #d7e3ef;overflow-wrap:anywhere}th{background:#eaf3fd}tbody tr:nth-child(even){background:#f5f8fc}' +
    '</style><title>illuminate HPLC Analyzer</title><h1>illuminate · HPLC Analyzer</h1>' + sections.join("") + "</html>";
}
