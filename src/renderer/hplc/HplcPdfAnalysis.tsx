import { useEffect, useMemo, useState, type MouseEvent } from "react";
import {
  analyzeAllHplcPdfReports, analyzeHplcPdfReport, formatPdfStatisticsCsv, formatSinglePdfReportMarkdown, gaussianSum,
  hplcPdfLevelLabels, isHplcPdfAnomaly, isHplcPdfOutlier, reconstructChromatogram, summarizeBatchPdfStatistics,
  type HplcPdfDiagnosisLevel, type HplcPdfMetricPosition, type HplcPdfStatisticalReport, type HplcReconstructedPeak,
} from "../../shared/hplc/pdf-statistics";
import type { HplcBatch } from "../../shared/hplc/types";
import { HplcChartFrame } from "./HplcCharts";
import { formatLabels, num, stateLabel } from "./HplcParts";

export interface HplcPdfAnalysisProps {
  batch: HplcBatch;
  initialFileID?: string;
  onOriginal?: (fileID: string) => void;
  onOpenQuantitation?: () => void;
}

type Filter = "all" | "anomaly" | "outlier" | "ok" | "excluded";

const kindColors: Record<HplcReconstructedPeak["kind"], string> = {
  substrate: "#245fb7", product: "#137c79", reference: "#905eb1", unidentified: "#c56c1a",
};
const kindLabels: Record<HplcReconstructedPeak["kind"], string> = { substrate: "底物", product: "产物", reference: "参比", unidentified: "未识别峰" };
const roleLabels = { substrate: "底物", product: "产物", reference: "参比" } as const;
const levelState: Record<HplcPdfDiagnosisLevel, string> = { ok: "parsed", info: "parsed", warning: "review", error: "failed" };
const levelColors: Record<HplcPdfDiagnosisLevel, string> = { ok: "#1c7a4b", info: "#245fb7", warning: "#a35f12", error: "#a92f2a" };

const fixed = (value: number | undefined, digits = 2) => value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(digits);
const pct = (value: number | undefined, digits = 1) => value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(digits) + "%";
const signed = (value: number | undefined, digits = 3) => value === undefined || !Number.isFinite(value) ? "—" : (value >= 0 ? "+" : "") + value.toFixed(digits);
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 120) || "hplc";

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement("textarea");
  area.value = text;
  document.body.appendChild(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function QcPill({ report }: { report: HplcPdfStatisticalReport }) {
  return <span className="hplc-state" data-state={levelState[report.qcLevel]} title={report.diagnoses.map((item) => item.title).join("；")}>
    {report.excluded ? "未纳入 · " : ""}{hplcPdfLevelLabels[report.qcLevel]}
  </span>;
}

export function HplcPdfAnalysis({ batch, initialFileID, onOriginal, onOpenQuantitation }: HplcPdfAnalysisProps) {
  const reports = useMemo(() => [...analyzeAllHplcPdfReports(batch)].sort((a, b) =>
    a.effectiveSampleName.localeCompare(b.effectiveSampleName, "zh-CN", { numeric: true }) || a.path.localeCompare(b.path)), [batch]);
  const summary = useMemo(() => summarizeBatchPdfStatistics(reports), [reports]);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedID, setSelectedID] = useState(() => initialFileID ? analyzeHplcPdfReport(batch, initialFileID)?.reportID ?? "" : "");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!initialFileID) return;
    const match = analyzeHplcPdfReport(batch, initialFileID);
    if (match) setSelectedID(match.reportID);
  }, [batch, initialFileID]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  const groups = useMemo(() => [...new Set(reports.map((item) => item.group))].sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true })), [reports]);
  const needle = query.trim().toLowerCase();
  const filtered = reports.filter((item) => (!group || item.group === group) &&
    (!needle || [item.fileName, item.effectiveSampleName, item.internalSampleName ?? "", item.group].join(" ").toLowerCase().includes(needle)) &&
    (filter === "all" || (filter === "anomaly" && isHplcPdfAnomaly(item)) || (filter === "outlier" && isHplcPdfOutlier(item)) ||
      (filter === "ok" && !item.excluded && !isHplcPdfAnomaly(item)) || (filter === "excluded" && item.excluded)));
  const selected = reports.find((item) => item.reportID === selectedID) ?? filtered[0];

  function exportCsv() {
    downloadBlob(new Blob(["\ufeff" + formatPdfStatisticsCsv(filtered.length ? filtered : reports)], { type: "text/csv;charset=utf-8" }),
      safeName(batch.name) + "_单PDF统计.csv");
    setNotice("已导出 " + (filtered.length || reports.length) + " 份 PDF 的统计表 (CSV)。");
  }

  if (!reports.length) return <section className="hplc-card"><h2>单 PDF 统计分析</h2>
    <p className="hplc-caption">当前批次没有可解析的 PDF 峰报告。请先在「导入」中添加 ChemStation PDF 或压缩包。</p></section>;

  return <>
    <section className="hplc-card">
      <div className="hplc-row hplc-section-head">
        <div><h2>全批各 PDF 统计总览</h2>
          <p>逐份 PDF 的峰统计、定量、物料衡算与组内统计位置；点击任一行查看单 PDF 深度统计报告。{summary.primaryProduct ? "主产物：" + summary.primaryProduct + "。" : ""}</p></div>
        <div className="hplc-actions">
          {onOpenQuantitation && <button type="button" className="button" onClick={onOpenQuantitation}>定量设置</button>}
          <button type="button" className="button" onClick={exportCsv}>导出全批 PDF 统计表 (CSV)</button>
        </div>
      </div>
      <dl className="hplc-metrics">
        <div><dt>PDF 总数</dt><dd>{summary.total}</dd></div>
        <div><dt>定量正常</dt><dd>{summary.quantifiedOk}</dd></div>
        <div data-alert={summary.anomalies > 0 ? "true" : undefined}><dt>异常 / 离群</dt><dd>{summary.anomalies} / {summary.outliers}</dd></div>
        <div data-alert={summary.meanMassBalancePct !== undefined && (summary.meanMassBalancePct > 108 || summary.meanMassBalancePct < 75) ? "true" : undefined}>
          <dt>平均物料衡算</dt><dd>{pct(summary.meanMassBalancePct)}</dd></div>
        <div><dt>平均主产物产率</dt><dd>{pct(summary.meanPrimaryYieldPct)}</dd></div>
      </dl>
      <div className="hplc-filters" style={{ marginTop: 11 }}>
        <input type="search" aria-label="搜索 PDF" placeholder="搜索文件名、样品编号或实验组" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="实验组筛选" value={group} onChange={(event) => setGroup(event.target.value)}>
          <option value="">全部实验组</option>
          {groups.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select aria-label="异常筛选" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
          <option value="all">全部 PDF</option><option value="anomaly">仅警告 / 错误</option><option value="outlier">仅组内离群</option>
          <option value="ok">仅正常</option><option value="excluded">仅未纳入统计</option>
        </select>
        <span className="hplc-caption">{filtered.length} / {reports.length} 份</span>
        {notice && <span className="hplc-state" data-state="parsed" role="status">{notice}</span>}
      </div>
      <div className="hplc-table-scroll" tabIndex={0} aria-label="全批各 PDF 统计总览表" style={{ maxHeight: 340, overflow: "auto" }}>
        <table className="hplc-table" aria-label="全批各 PDF 统计总览表">
          <thead><tr>{["样品", "文件", "实验组", "峰数", "目标物面积%", "杂质%", "主产物产率%", "转化率%", "物料衡算%", "组内 Z", "QC"].map((title) =>
            <th key={title} scope="col">{title}</th>)}</tr></thead>
          <tbody>{filtered.map((item) => {
            const z = item.comparisons.find((entry) => entry.metric === "yield")?.group.zScore;
            const active = item.reportID === selected?.reportID;
            return <tr key={item.reportID} aria-selected={active} tabIndex={0} style={{ cursor: "pointer", background: active ? "#e3eefc" : undefined }}
              onClick={() => setSelectedID(item.reportID)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedID(item.reportID); } }}>
              <td><b>{item.effectiveSampleName}</b>{item.mismatched ? " ⚠" : ""}</td>
              <td title={item.path}>{item.fileName}</td>
              <td>{item.group}{item.groupInferred ? "*" : ""}</td>
              <td>{item.peakCount}</td>
              <td>{pct(item.matchedAreaSharePct)}</td>
              <td>{pct(item.impurityAreaSharePct)}</td>
              <td>{pct(item.primaryYieldPct)}</td>
              <td>{pct(item.conversionPct)}</td>
              <td style={{ color: item.massBalancePct !== undefined && (item.massBalancePct > 108 || item.massBalancePct < 75) ? levelColors.warning : undefined }}>{pct(item.massBalancePct)}</td>
              <td style={{ color: z !== undefined && Math.abs(z) >= 2 ? levelColors.warning : undefined }}>{fixed(z)}</td>
              <td><QcPill report={item} /></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      {groups.some((item) => reports.some((report) => report.group === item && report.groupInferred)) &&
        <p className="hplc-caption">* 未设置分组规则时按样品编号前缀自动推断实验组（如 325B-A-1 → 325B-A）。</p>}
      {!filtered.length && <p className="hplc-caption">当前筛选条件下没有 PDF。</p>}
    </section>
    {selected && <HplcPdfDetail key={selected.reportID} batch={batch} report={selected} reports={reports} onOriginal={onOriginal}
      onSelect={setSelectedID} onExportCsv={exportCsv} onNotice={setNotice} />}
  </>;
}

function HplcPdfDetail({ batch, report, reports, onOriginal, onSelect, onExportCsv, onNotice }: {
  batch: HplcBatch; report: HplcPdfStatisticalReport; reports: HplcPdfStatisticalReport[];
  onOriginal?: (fileID: string) => void; onSelect(id: string): void; onExportCsv(): void; onNotice(text: string): void;
}) {
  const index = reports.findIndex((item) => item.reportID === report.reportID);
  const quantified = report.analytes.length > 0;
  return <>
    <section className="hplc-card" aria-label="单 PDF 深度统计报告">
      <div className="hplc-row hplc-section-head">
        <div style={{ minWidth: 0 }}>
          <h2 style={{ overflowWrap: "anywhere" }}>{report.fileName}</h2>
          <p>内部 Sample Name：<b>{report.internalSampleName ?? "—"}</b> · 统计样品名：<b>{report.effectiveSampleName}</b></p>
        </div>
        <div className="hplc-actions">
          <button type="button" className="button hplc-small" disabled={index <= 0} onClick={() => onSelect(reports[index - 1].reportID)}>上一份</button>
          <button type="button" className="button hplc-small" disabled={index < 0 || index >= reports.length - 1} onClick={() => onSelect(reports[index + 1].reportID)}>下一份</button>
          {onOriginal && <button type="button" className="button" onClick={() => onOriginal(report.fileID)}>导出原 PDF</button>}
          <button type="button" className="button" onClick={() => void copyText(formatSinglePdfReportMarkdown(report))
            .then(() => onNotice("已复制单份统计摘要 (Markdown)。"), () => onNotice("复制失败，请检查剪贴板权限。"))}>复制单份统计摘要 (Markdown)</button>
          <button type="button" className="button" onClick={onExportCsv}>导出全批 PDF 统计表 (CSV)</button>
        </div>
      </div>
      <div className="hplc-actions" style={{ marginBottom: 8 }}>
        <span className="hplc-state" data-state="parsed">实验组 · {report.group}{report.groupInferred ? "（推断）" : ""}</span>
        <QcPill report={report} />
        {report.mismatched && <span className="hplc-state" data-state={report.identityConfirmed ? "parsed" : "failed"}>{report.identityConfirmed ? "编号错位 · 已确认" : "编号错位"}</span>}
        {report.noPeaks && <span className="hplc-state" data-state="review">空白 / 无峰</span>}
        {report.diagnoses.some((item) => item.code.startsWith("group-outlier")) && <span className="hplc-state" data-state="review">组内离群</span>}
      </div>
      <dl className="hplc-meta">
        <div><dt>报告类型</dt><dd>{formatLabels[report.format]}</dd></div>
        <div><dt>文件编号</dt><dd>{report.fileSampleID}</dd></div>
        <div><dt>进样日期</dt><dd>{report.injectionDate ?? "—"}</dd></div>
        <div><dt>进样量（µL）</dt><dd>{num(report.injectionVolumeUl)}</dd></div>
        <div><dt>波长（nm）</dt><dd>{num(report.wavelengthNm)}</dd></div>
        <div><dt>峰数（匹配 / 未识别）</dt><dd>{report.peakCount}（{report.matchedPeakCount} / {report.unidentifiedPeakCount}）</dd></div>
        <div><dt>总峰面积</dt><dd>{num(report.totalArea === undefined ? undefined : Number(report.totalArea.toPrecision(6)))}</dd></div>
        <div><dt>RT 范围（min）</dt><dd>{report.retentionSpanMin ? fixed(report.retentionSpanMin[0], 3) + " – " + fixed(report.retentionSpanMin[1], 3) : "—"}</dd></div>
        <div><dt>主峰</dt><dd>{report.dominantPeak ? fixed(report.dominantPeak.retentionMin, 3) + " min · " + pct(report.dominantPeak.areaSharePct) + " · " + (report.dominantPeak.compound ?? "未识别") : "—"}</dd></div>
      </dl>
      <p className="hplc-caption hplc-path" title={report.path}>{report.path}</p>
    </section>

    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>重构色谱峰形图</h2>
        <p>按峰表重建高斯峰 h(t) = H·exp(−(t − t<sub>R</sub>)² / 2σ²)，σ = W / 2.355（缺峰宽时取 0.035 min）；悬停读数，点击固定。</p></div></div>
      {report.peaks.length ? <Chromatogram report={report} batchName={batch.name} onNotice={onNotice} />
        : <p className="hplc-caption">该 PDF 无峰，无法重构色谱图。</p>}
    </section>

    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>定量与物料衡算</h2>
        <p>物料衡算闭合度 = (剩余底物 mmol + Σ 产物底物当量 mmol) / 初始底物 mmol × 100%，产物当量已按化学计量（如苯频哪醇 0.5）换算。</p></div></div>
      {quantified ? <QuantTable report={report} /> : <p className="hplc-caption">尚未设置底物 / 产物。请在「定量设置」中录入目标物、保留时间与标准曲线。</p>}
      <MassBalanceBar report={report} />
    </section>

    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>组内与全批统计位置</h2>
        <p>组「{report.group}」与全批有效 PDF 的均值 ± SD；深色带为组内 ±1 SD，浅色带为全批 ±1 SD，圆点为本 PDF。</p></div></div>
      <PositionTable comparisons={report.comparisons} />
    </section>

    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>峰分离与理论塔板数</h2>
        <p>N = 16 (t<sub>R</sub> / W)²；R<sub>s</sub> = 2 (t<sub>R2</sub> − t<sub>R1</sub>) / (W<sub>1</sub> + W<sub>2</sub>)。平均 N ≈ {fixed(report.meanTheoreticalPlates, 0)}，最小 R<sub>s</sub> = {fixed(report.minResolution)}。</p></div></div>
      <PeakTable report={report} />
    </section>

    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>诊断结论</h2><p>{report.diagnoses.length} 条</p></div></div>
      <Diagnoses report={report} />
    </section>
  </>;
}

/* ---------------------------------------------- chromatogram ---------------------------------------------- */

const W = 820, H = 310, L = 70, R = 22, T = 34, B = 50;
const PW = W - L - R, PH = H - T - B;

function Chromatogram({ report, batchName, onNotice }: { report: HplcPdfStatisticalReport; batchName: string; onNotice(text: string): void }) {
  const chromatogram = useMemo(() => reconstructChromatogram(report), [report]);
  const [hover, setHover] = useState<number>();
  const [pinned, setPinned] = useState<number>();
  const { tMax, peaks, trace } = chromatogram;
  const yMax = chromatogram.yMax * 1.12 || 1;
  const x = (t: number) => L + PW * t / tMax;
  const y = (v: number) => T + PH * (1 - v / yMax);
  const xTicks = Array.from({ length: Math.floor(tMax) + 1 }, (_, i) => i);
  const yTicks = Array.from({ length: 6 }, (_, i) => yMax * i / 5);
  const line = trace.map(([t, v], i) => (i ? "L" : "M") + x(t).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
  const fills = peaks.map((peak) => {
    const points: string[] = [];
    const from = Math.max(0, peak.retentionMin - 4 * peak.sigmaMin), to = Math.min(tMax, peak.retentionMin + 4 * peak.sigmaMin);
    for (let i = 0; i <= 48; i++) {
      const t = from + (to - from) * i / 48;
      points.push(x(t).toFixed(1) + " " + y(peak.height * Math.exp(-0.5 * ((t - peak.retentionMin) / peak.sigmaMin) ** 2)).toFixed(1));
    }
    return { peak, d: "M" + x(from).toFixed(1) + " " + y(0) + " L" + points.join(" L") + " L" + x(to).toFixed(1) + " " + y(0) + " Z" };
  });
  const labelled = [...peaks].filter((peak) => peak.kind !== "unidentified").concat(
    [...peaks].filter((peak) => peak.kind === "unidentified").sort((a, b) => b.height - a.height).slice(0, 3));
  const cursor = pinned ?? hover;
  const nearest = cursor === undefined ? undefined : peaks.reduce<HplcReconstructedPeak | undefined>((best, peak) =>
    Math.abs(peak.retentionMin - cursor) <= 3 * peak.sigmaMin + 0.02 && (!best || Math.abs(peak.retentionMin - cursor) < Math.abs(best.retentionMin - cursor)) ? peak : best, undefined);
  const stat = nearest && report.peaks.find((peak) => peak.id === nearest.id);
  const kinds = [...new Set(peaks.map((peak) => peak.kind))];

  function toTime(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - box.left) / box.width * W;
    if (px < L || px > W - R) return undefined;
    return (px - L) / PW * tMax;
  }

  return <>
    <HplcChartFrame title={"重构色谱峰形图 · " + report.fileName} legend={(["substrate", "product", "reference", "unidentified"] as const).map((kind) => kindLabels[kind])}
      onExport={(kind, data) => void data().then((bytes) => {
        downloadBlob(new Blob([new Uint8Array(bytes)], { type: kind === "svg" ? "image/svg+xml" : "image/png" }),
          safeName(batchName + "_" + report.effectiveSampleName) + "_重构色谱." + kind);
        onNotice("已导出重构色谱图 (" + kind.toUpperCase() + ")。");
      }, (error: unknown) => onNotice(error instanceof Error ? error.message : "图表导出失败。"))}>
      <svg xmlns="http://www.w3.org/2000/svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={"重构色谱峰形图 " + report.fileName}
        style={{ fontFamily: 'Segoe UI, "Microsoft YaHei", sans-serif', fontSize: 12, fill: "#263950", cursor: "crosshair" }}
        onPointerMove={(event) => setHover(toTime(event))} onPointerLeave={() => setHover(undefined)}
        onClick={(event) => { const t = toTime(event); setPinned((current) => current !== undefined || t === undefined ? undefined : t); }}>
        <rect width={W} height={H} rx={13} fill="#fff" />
        <text x={18} y={22} fontWeight={650}>{report.effectiveSampleName} · 重构色谱（{report.wavelengthNm ? report.wavelengthNm + " nm" : "UV"}）</text>
        {yTicks.map((v, i) => <g key={"y" + i}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e1e8f0" />
          <text x={L - 7} y={y(v) + 4} textAnchor="end" fontSize={10}>{Number(v.toPrecision(3))}</text>
        </g>)}
        {xTicks.map((t) => <g key={"x" + t}>
          <line x1={x(t)} x2={x(t)} y1={T + PH} y2={T + PH + 5} stroke="#8b9eb2" />
          <text x={x(t)} y={T + PH + 18} textAnchor="middle" fontSize={10}>{t}</text>
        </g>)}
        <line x1={L} x2={W - R} y1={T + PH} y2={T + PH} stroke="#8b9eb2" />
        <line x1={L} x2={L} y1={T} y2={T + PH} stroke="#8b9eb2" />
        <text x={L + PW / 2} y={H - 10} textAnchor="middle">保留时间 (min)</text>
        <text transform={`translate(16 ${T + PH / 2}) rotate(-90)`} textAnchor="middle">{chromatogram.heightEstimated ? "响应 (mAU, 部分由面积估算)" : "响应 (mAU)"}</text>
        {fills.map(({ peak, d }) => <path key={peak.id} d={d} fill={kindColors[peak.kind]} fillOpacity={peak.kind === "unidentified" ? 0.22 : 0.3} stroke="none">
          <title>{peak.label} · RT {fixed(peak.retentionMin, 3)} min · 面积 {num(peak.area)}</title>
        </path>)}
        <path d={line} fill="none" stroke="#1d2b3d" strokeWidth={1.4} />
        {labelled.map((peak) => <g key={"l" + peak.id}>
          <line x1={x(peak.retentionMin)} x2={x(peak.retentionMin)} y1={y(peak.height) - 3} y2={y(peak.height) - 10} stroke={kindColors[peak.kind]} />
          <text x={x(peak.retentionMin)} y={Math.max(T - 2, y(peak.height) - 13)} textAnchor="middle" fontSize={10} fill={kindColors[peak.kind]} fontWeight={600}>
            {peak.kind === "unidentified" ? fixed(peak.retentionMin, 2) : peak.label + " " + fixed(peak.retentionMin, 2)}
          </text>
        </g>)}
        {cursor !== undefined && <g pointerEvents="none">
          <line x1={x(cursor)} x2={x(cursor)} y1={T} y2={T + PH} stroke={pinned !== undefined ? "#a92f2a" : "#526e94"} strokeDasharray="4 3" />
          <circle cx={x(cursor)} cy={y(gaussianSum(peaks, cursor))} r={3.5} fill="#1d2b3d" />
        </g>}
      </svg>
    </HplcChartFrame>
    <div className="hplc-trend-values" aria-live="polite" style={{ minHeight: 28 }}>
      {cursor === undefined ? <span>将鼠标移到图上查看读数；共 {peaks.length} 个峰（{kinds.map((kind) => kindLabels[kind]).join(" / ")}）。</span> : <>
        <span>{pinned !== undefined ? "📌 已固定" : "读数"} t = {fixed(cursor, 3)} min</span>
        <span>h(t) = {num(Number(gaussianSum(peaks, cursor).toPrecision(5)))}</span>
        {nearest && stat ? <>
          <span style={{ color: kindColors[nearest.kind] }}>{nearest.label}</span>
          <span>RT {fixed(stat.retentionMin, 3)} min</span>
          <span>面积 {num(stat.area)} · {pct(stat.areaSharePct)}</span>
          <span>W {num(stat.widthMin)} min</span>
          <span>N {fixed(stat.theoreticalPlates, 0)}</span>
          <span>Rs {fixed(stat.resolutionFromPrev)}</span>
          {stat.rtDeltaMin !== undefined && <span>ΔRT {signed(stat.rtDeltaMin)} min</span>}
        </> : <span>附近无峰</span>}
      </>}
    </div>
  </>;
}

/* ---------------------------------------------- tables & cards ---------------------------------------------- */

function QuantTable({ report }: { report: HplcPdfStatisticalReport }) {
  return <div className="hplc-table-scroll" tabIndex={0} aria-label="定量结果">
    <table className="hplc-table" aria-label="定量结果">
      <thead><tr>{["物质", "角色", "状态", "RT (min)", "ΔRT (min)", "峰面积", "面积占比%", "浓度 mg/mL", "反应液总质量 mg", "物质的量 mmol", "产率/剩余量%", "选择性%"].map((title) =>
        <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{report.analytes.map((item) => <tr key={item.analyteID}>
        <td><b>{item.compound}</b></td>
        <td><span style={{ color: kindColors[item.role] }}>{roleLabels[item.role]}</span></td>
        <td><span className="hplc-state" data-state={item.state === "matched" ? "parsed" : "review"}>{stateLabel[item.state]}</span></td>
        <td>{fixed(item.retentionMin, 3)}</td>
        <td>{signed(item.rtDeltaMin)}</td>
        <td>{num(item.area)}</td>
        <td>{pct(item.areaSharePct, 2)}</td>
        <td style={{ color: item.outsideCalibration ? levelColors.warning : undefined }} title={item.calibrationRangeMgMl ? "校准范围 " + item.calibrationRangeMgMl.join(" – ") + " mg/mL" : undefined}>
          {fixed(item.concentrationMgMl, 4)}{item.outsideCalibration ? " ⚠" : ""}</td>
        <td>{fixed(item.massMg, 3)}</td>
        <td>{fixed(item.amountMmol, 4)}</td>
        <td style={{ color: (item.yieldPct ?? 0) > 100 ? levelColors.warning : undefined }}>{item.role === "substrate" ? pct(item.remainingPct, 2) + " 剩余" : pct(item.yieldPct, 2)}</td>
        <td>{pct(item.selectivityPct, 2)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function MassBalanceBar({ report }: { report: HplcPdfStatisticalReport }) {
  const value = report.massBalancePct;
  const scale = 140;
  const remaining = report.remainingPct ?? 0;
  const products = report.initialMmol && report.productEquivalentMmol !== undefined ? report.productEquivalentMmol / report.initialMmol * 100 : 0;
  const color = value === undefined ? "#8b9eb2" : value > 108 || value < 75 ? levelColors.warning : levelColors.ok;
  const w = (pctValue: number) => Math.max(0, Math.min(100, pctValue / scale * 100)) + "%";
  return <div style={{ marginTop: 12 }}>
    <div className="hplc-row"><b>物料衡算闭合度 %</b>
      <span style={{ color, fontWeight: 700, fontSize: 18, fontVariantNumeric: "tabular-nums" }}>{pct(value)}</span></div>
    <div role="meter" aria-label="物料衡算闭合度" aria-valuemin={0} aria-valuemax={scale} aria-valuenow={value ?? 0}
      style={{ position: "relative", height: 18, marginTop: 6, borderRadius: 9, background: "#edf2f8", overflow: "hidden" }}>
      <div style={{ position: "absolute", left: w(75), width: `calc(${w(108)} - ${w(75)})`, top: 0, bottom: 0, background: "#dcefe4" }} title="合理区间 75–108%" />
      {value !== undefined && <>
        <div style={{ position: "absolute", left: 0, width: w(remaining), top: 4, bottom: 4, background: kindColors.substrate, borderRadius: 4 }} title={"剩余底物 " + pct(remaining)} />
        <div style={{ position: "absolute", left: w(remaining), width: w(products), top: 4, bottom: 4, background: kindColors.product, borderRadius: 4 }} title={"产物当量 " + pct(products)} />
      </>}
      <div style={{ position: "absolute", left: w(100), top: 0, bottom: 0, width: 2, background: "#1d2b3d" }} title="100%" />
    </div>
    <div className="hplc-row hplc-caption" style={{ fontSize: 12 }}>
      <span>■ <span style={{ color: kindColors.substrate }}>剩余底物 {pct(report.remainingPct)}</span> · ■ <span style={{ color: kindColors.product }}>产物当量 {pct(report.productEquivalentMmol === undefined ? undefined : products)}</span> · 转化率 {pct(report.conversionPct)}</span>
      <span>绿色区间 75–108% · 刻度 0–{scale}%</span>
    </div>
    {value === undefined && <p className="hplc-caption">需要初始底物摩尔量、稀释倍数、反应体积、标准曲线及分子量 / 化学计量才能计算闭合度。</p>}
  </div>;
}

function PositionBar({ item }: { item: HplcPdfMetricPosition }) {
  const values = [item.value, item.group.mean, item.batch.batchMean].filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (!values.length) return <span className="hplc-caption">—</span>;
  const extents = [...values,
    ...(item.group.mean !== undefined && item.group.sd ? [item.group.mean - item.group.sd, item.group.mean + item.group.sd] : []),
    ...(item.batch.batchMean !== undefined && item.batch.batchSD ? [item.batch.batchMean - item.batch.batchSD, item.batch.batchMean + item.batch.batchSD] : [])];
  let low = Math.min(...extents), high = Math.max(...extents);
  const pad = (high - low) * 0.12 || Math.abs(high) * 0.1 || 1;
  low -= pad; high += pad;
  const width = 240, x = (v: number) => 6 + (width - 12) * (v - low) / (high - low);
  const z = item.group.zScore;
  const color = z !== undefined && Math.abs(z) >= 2 ? levelColors.error : z !== undefined && Math.abs(z) >= 1 ? levelColors.warning : levelColors.ok;
  return <svg width={width} height={30} viewBox={`0 0 ${width} 30`} role="img" aria-label={item.label + " 统计位置"}>
    <line x1={6} x2={width - 6} y1={15} y2={15} stroke="#d9e3ee" />
    {item.batch.batchMean !== undefined && item.batch.batchSD !== undefined &&
      <rect x={x(item.batch.batchMean - item.batch.batchSD)} width={Math.max(1, x(item.batch.batchMean + item.batch.batchSD) - x(item.batch.batchMean - item.batch.batchSD))} y={6} height={18} fill="#e6ecf3" rx={3} />}
    {item.batch.batchMean !== undefined && <line x1={x(item.batch.batchMean)} x2={x(item.batch.batchMean)} y1={4} y2={26} stroke="#8b9eb2" strokeDasharray="2 2"><title>全批均值 {fixed(item.batch.batchMean)}</title></line>}
    {item.group.mean !== undefined && item.group.sd !== undefined &&
      <rect x={x(item.group.mean - item.group.sd)} width={Math.max(1, x(item.group.mean + item.group.sd) - x(item.group.mean - item.group.sd))} y={10} height={10} fill="#b9d2f2" rx={3} />}
    {item.group.mean !== undefined && <line x1={x(item.group.mean)} x2={x(item.group.mean)} y1={8} y2={22} stroke="#245fb7" strokeWidth={2}><title>组均值 {fixed(item.group.mean)}</title></line>}
    {item.value !== undefined && <circle cx={x(item.value)} cy={15} r={5} fill={color} stroke="#fff" strokeWidth={1.5}><title>本 PDF {fixed(item.value)}</title></circle>}
  </svg>;
}

function PositionTable({ comparisons }: { comparisons: HplcPdfMetricPosition[] }) {
  return <div className="hplc-table-scroll" tabIndex={0} aria-label="组内与全批统计位置">
    <table className="hplc-table" aria-label="组内与全批统计位置">
      <thead><tr>{["指标", "本 PDF", "组均值 ± SD", "n", "RSD%", "Z-score", "组内排名", "全批均值 ± SD", "全批 Z", "百分位", "位置"].map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{comparisons.map((item) => {
        const digits = item.metric === "totalArea" ? 0 : 2;
        const z = item.group.zScore;
        return <tr key={item.metric}>
          <td><b>{item.label}</b> <span className="hplc-caption">{item.unit}</span></td>
          <td>{fixed(item.value, digits)}</td>
          <td>{fixed(item.group.mean, digits)} ± {fixed(item.group.sd, digits)}</td>
          <td>{item.group.n}</td>
          <td>{fixed(item.group.rsdPct, 1)}</td>
          <td style={{ color: z !== undefined && Math.abs(z) >= 2 ? levelColors.error : undefined, fontWeight: z !== undefined && Math.abs(z) >= 2 ? 700 : undefined }}>{fixed(z)}</td>
          <td>{item.group.rankInGroup === undefined ? "—" : item.group.rankInGroup + " / " + item.group.n}</td>
          <td>{fixed(item.batch.batchMean, digits)} ± {fixed(item.batch.batchSD, digits)} <span className="hplc-caption">(n={item.batch.n})</span></td>
          <td>{fixed(item.batch.batchZScore)}</td>
          <td>{fixed(item.batch.percentile, 0)}</td>
          <td><PositionBar item={item} /></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function PeakTable({ report }: { report: HplcPdfStatisticalReport }) {
  if (!report.peaks.length) return <p className="hplc-caption">无峰。</p>;
  return <div className="hplc-table-scroll" tabIndex={0} aria-label="峰分离与理论塔板数" style={{ maxHeight: 360, overflow: "auto" }}>
    <table className="hplc-table" aria-label="峰分离与理论塔板数">
      <thead><tr>{["峰号", "RT (min)", "归属", "ΔRT (min)", "峰宽 W (min)", "峰面积", "面积%", "峰高", "理论塔板数 N", "分离度 Rs"].map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{report.peaks.map((peak) => <tr key={peak.id}>
        <td>{peak.number}</td>
        <td>{fixed(peak.retentionMin, 3)}</td>
        <td style={{ color: kindColors[peak.matchedRole ?? "unidentified"] }}>{peak.matchedAnalyte ?? peak.compound ?? "未识别"}</td>
        <td>{signed(peak.rtDeltaMin)}</td>
        <td>{num(peak.widthMin)}</td>
        <td>{num(peak.area)}</td>
        <td>{pct(peak.areaSharePct, 2)}</td>
        <td>{num(peak.height)}</td>
        <td>{fixed(peak.theoreticalPlates, 0)}</td>
        <td style={{ color: peak.resolutionFromPrev !== undefined && peak.resolutionFromPrev < 1.5 ? levelColors.warning : undefined }}>{fixed(peak.resolutionFromPrev)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Diagnoses({ report }: { report: HplcPdfStatisticalReport }) {
  return <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 7 }}>
    {report.diagnoses.map((item, index) => <li key={item.code + index}
      style={{ borderLeft: "4px solid " + levelColors[item.level], background: "var(--paper, #f6f9fd)", borderRadius: 6, padding: "7px 10px" }}>
      <div><span className="hplc-state" data-state={levelState[item.level]}>{hplcPdfLevelLabels[item.level]}</span> <b>{item.title}</b></div>
      <div className="hplc-caption" style={{ margin: "3px 0 0", lineHeight: 1.55 }}>{item.detail}</div>
    </li>)}
  </ul>;
}

/* ---------------------------------------------- compact strip (used in 报告解析) ---------------------------------------------- */

export function HplcPdfStatsStrip({ batch, reportID }: { batch: HplcBatch; reportID: string }) {
  const report = useMemo(() => analyzeHplcPdfReport(batch, reportID), [batch, reportID]);
  if (!report) return null;
  const z = report.comparisons.find((item) => item.metric === "yield")?.group;
  const issues = report.diagnoses.filter((item) => item.level !== "ok");
  const alert = (flag: boolean) => flag ? "true" : undefined;
  return <details className="hplc-reference" open>
    <summary>单 PDF 色谱与统计指标 <span>{hplcPdfLevelLabels[report.qcLevel]}{issues.length ? " · " + issues.length + " 条提示" : ""}</span></summary>
    <dl className="hplc-metrics" style={{ marginTop: 8 }}>
      <div><dt>目标物面积占比</dt><dd>{pct(report.matchedAreaSharePct)}</dd></div>
      <div data-alert={alert((report.impurityAreaSharePct ?? 0) > 25)}><dt>杂质面积占比</dt><dd>{pct(report.impurityAreaSharePct)}</dd></div>
      <div><dt>平均理论塔板数 N</dt><dd>{fixed(report.meanTheoreticalPlates, 0)}</dd></div>
      <div data-alert={alert(report.minResolution !== undefined && report.minResolution < 1.5)}><dt>最小分离度 Rs</dt><dd>{fixed(report.minResolution)}</dd></div>
      <div data-alert={alert(report.massBalancePct !== undefined && (report.massBalancePct > 108 || report.massBalancePct < 75))}><dt>物料衡算闭合度</dt><dd>{pct(report.massBalancePct)}</dd></div>
      <div data-alert={alert(z?.zScore !== undefined && Math.abs(z.zScore) >= 2)}><dt>组内 Z（{report.group}）</dt>
        <dd>{fixed(z?.zScore)}{z?.rankInGroup !== undefined ? <small style={{ fontSize: 12, fontWeight: 500 }}> · {z.rankInGroup}/{z.n}</small> : null}</dd></div>
    </dl>
    {issues.length > 0 && <div className="hplc-actions" style={{ marginTop: 8 }}>
      {issues.slice(0, 6).map((item, index) => <span key={item.code + index} className="hplc-state" data-state={levelState[item.level]} title={item.detail}>{item.title}</span>)}
    </div>}
  </details>;
}
