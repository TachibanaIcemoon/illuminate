import { useState } from "react";
import type { HplcBatch, HplcConfig, HplcReport, HplcReview as Review } from "../../shared/hplc/types";
import { formatLabels, HplcTable, HplcWarningTable, num, qcLabels, shortFile } from "./HplcParts";
import { HplcPdfStatsStrip } from "./HplcPdfAnalysis";

export function HplcReview({ batch, disabled, onSave, onOriginal }: {
  batch: HplcBatch; disabled: boolean; onSave(config: HplcConfig): Promise<HplcBatch | undefined>; onOriginal(file: string): void;
}) {
  const [query, setQuery] = useState("");
  const [onlyMismatch, setOnlyMismatch] = useState(false);
  const [selectedID, setSelectedID] = useState("");
  const filtered = batch.reports.filter((report) => (!onlyMismatch || report.mismatched) &&
    (report.path + " " + (report.sampleName ?? "") + " " + (batch.config.reviews[report.id]?.correctedName ?? "")).toLowerCase().includes(query.trim().toLowerCase()));
  const selected = filtered.find((item) => item.id === selectedID) ?? filtered[0];
  const result = batch.analysis.results.find((item) => item.id === selected?.id);
  const [qcScope, setQcScope] = useState("current");
  const [qcCode, setQcCode] = useState("");
  const [qcPage, setQcPage] = useState(0);
  const issues = batch.analysis.warnings.filter((warning) => (qcScope === "all" || !selected || warning.file === selected.path) &&
    (!qcCode || warning.code === qcCode));
  const issuePage = Math.min(qcPage, Math.max(0, Math.ceil(issues.length / 60) - 1));
  return <>
    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>样品报告</h2><p>{filtered.length} / {batch.reports.length} 份</p></div>
        {selected && <button type="button" className="button" onClick={() => onOriginal(selected.fileID)}>保存 PDF / 表格原件</button>}
      </div>
      <div className="hplc-filters">
        <input type="search" aria-label="搜索样品报告" placeholder="搜索样品编号或文件名" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="选择样品报告" value={selected?.id ?? ""} disabled={filtered.length === 0}
          onChange={(e) => { setSelectedID(e.target.value); setQcPage(0); }}>
          {!filtered.length && <option value="">无匹配报告</option>}
          {filtered.map((report) => <option key={report.id} value={report.id}>
            {report.sampleName || "缺样品名"} · {shortFile(report.path)}{report.mismatched ? " · 编号不一致" : ""}
          </option>)}
        </select>
        <label className="hplc-check"><input type="checkbox" checked={onlyMismatch} onChange={(e) => setOnlyMismatch(e.target.checked)} />仅编号不一致</label>
      </div>
      {selected && <>
        <h3 className="hplc-sample-title">{result?.sample ?? selected.sampleName ?? "缺样品名"}</h3>
        <dl className="hplc-meta">
          <div><dt>报告类型</dt><dd>{formatLabels[selected.format]}</dd></div><div><dt>内部编号</dt><dd>{selected.sampleName ?? "—"}</dd></div>
          <div><dt>进样日期</dt><dd>{selected.injectionDate ?? "—"}</dd></div><div><dt>进样量（µL）</dt><dd>{num(selected.injectionVolumeUl)}</dd></div>
          <div><dt>波长（nm）</dt><dd>{num(selected.wavelengthNm)}</dd></div><div><dt>实测峰</dt><dd>{selected.peaks.length}</dd></div>
        </dl>
        <p className="hplc-caption hplc-path" title={selected.path}>{selected.path}</p>
        {selected.mismatched && <p className="hplc-inline-warning">
          文件名 {shortFile(selected.path)}，报告内部编号 {selected.sampleName}。
          {batch.config.reviews[selected.id]?.identityConfirmed ? "已人工确认。" : "确认前暂不纳入统计。"}
        </p>}
        {!selected.peaks.length && selected.noPeaks && <p className="hplc-caption">报告原文标记 No peaks found。</p>}
        <HplcPdfStatsStrip batch={batch} reportID={selected.id} />
        {(selected.peaks.length > 0 || !!selected.notDetected?.length) && <HplcTable label="原始峰表"
          header={["峰号", "RT (min)", "峰类型", "宽 (min)", "峰面积", "峰高", "面积 %", "Amt / Area", "报告 Amount", "物质", "页"]}
          rows={[
            ...selected.peaks.map((peak) => [peak.number, num(peak.retentionMin), peak.type, num(peak.widthMin), num(peak.area),
              num(peak.height), num(peak.areaPercent), num(peak.amountPerArea),
              peak.reportedAmount === undefined ? "—" : num(peak.reportedAmount) + " " + (peak.reportedAmountUnit ?? ""), peak.compound, peak.page]),
            ...(selected.notDetected ?? []).map((entry) => ["—", num(entry.retentionMin), "未检出", "—", "—", "—", "—", "—", "—", entry.compound, entry.page]),
          ]} />}
        <ReviewForm key={selected.id + ":" + batch.revision} batch={batch} report={selected} disabled={disabled} onSave={onSave} />
      </>}
    </section>
    {batch.references.length > 0 && <details className="hplc-card hplc-collapsible">
      <summary>资料与 OCR 原文 <span>{batch.references.length}</span></summary>
      {batch.references.map((ref) => <details key={ref.fileID + ref.name} className="hplc-reference">
        <summary>{ref.name}</summary>
        <p className="hplc-caption hplc-path">{ref.source}</p>
        <pre>{ref.preview || "未提取到可读文字。"}</pre>
        <button type="button" className="button hplc-small" onClick={() => onOriginal(ref.fileID)}>保存原件</button>
      </details>)}
    </details>}
    <details className="hplc-card hplc-collapsible">
      <summary>质量控制 <span>{batch.analysis.warnings.length}</span></summary>
      <div className="hplc-filters">
        <select aria-label="QC 范围" value={qcScope} onChange={(event) => { setQcScope(event.target.value); setQcPage(0); }}>
          <option value="current">当前报告</option><option value="all">整个批次</option>
        </select>
        <select aria-label="QC 类型" value={qcCode} onChange={(event) => { setQcCode(event.target.value); setQcPage(0); }}>
          <option value="">所有类型</option>
          {[...new Set(batch.analysis.warnings.map((item) => item.code))].sort().map((code) =>
            <option key={code} value={code}>{qcLabels[code] ?? code}</option>)}
        </select>
      </div>
      {issues.length ? <><HplcWarningTable warnings={issues.slice(issuePage * 60, (issuePage + 1) * 60)} />
        {issues.length > 60 && <div className="hplc-actions hplc-pagination">
          <button className="button" type="button" disabled={!issuePage} onClick={() => setQcPage(issuePage - 1)}>上一页</button>
          <span>{issuePage + 1} / {Math.ceil(issues.length / 60)}</span>
          <button className="button" type="button" disabled={(issuePage + 1) * 60 >= issues.length} onClick={() => setQcPage(issuePage + 1)}>下一页</button>
        </div>}</> : <p className="hplc-caption">当前筛选没有 QC 记录。</p>}
    </details>
    <details className="hplc-card hplc-collapsible">
      <summary>修改记录 <span>{batch.audit.length}</span></summary>
      {[...batch.audit].reverse().map((audit, index) => <details className="hplc-reference" key={audit.at + ":" + index}>
        <summary>{new Date(audit.at).toLocaleString("zh-CN")} · {audit.detail}</summary>
        {audit.changes && <pre>{JSON.stringify(audit.changes, null, 2)}</pre>}
      </details>)}
    </details>
  </>;
}

function ReviewForm({ batch, report, disabled, onSave }: {
  batch: HplcBatch; report: HplcReport; disabled: boolean; onSave(config: HplcConfig): Promise<HplcBatch | undefined>;
}) {
  const [review, setReview] = useState<Review>(batch.config.reviews[report.id] ?? {});
  const update = (value: Partial<Review>) => setReview((previous) => ({ ...previous, ...value }));
  return <details className="hplc-reference" open={report.mismatched && !batch.config.reviews[report.id]?.identityConfirmed ? true : undefined}>
    <summary>人工复核与分组</summary>
    <form onSubmit={(event) => {
      event.preventDefault();
      void onSave({ ...batch.config, reviews: { ...batch.config.reviews, [report.id]: {
        ...review, correctedName: review.correctedName?.trim() || undefined, group: review.group?.trim() || undefined,
      } } });
    }}>
      <div className="hplc-fields">
        <label className="hplc-field">校正后的样品编号<input maxLength={240} value={review.correctedName ?? ""}
          placeholder={report.sampleName ?? ""} onChange={(e) => update({ correctedName: e.target.value })} /></label>
        <label className="hplc-field">实验组<input maxLength={240} value={review.group ?? ""}
          placeholder="沿用批次分组规则" onChange={(e) => update({ group: e.target.value })} /></label>
      </div>
      <div className="hplc-actions">
        {report.mismatched && <label className="hplc-check"><input type="checkbox" checked={!!review.identityConfirmed}
          onChange={(e) => update({ identityConfirmed: e.target.checked })} />已核对原报告中的样品身份</label>}
        <label className="hplc-check"><input type="checkbox" checked={!!review.excluded}
          onChange={(e) => update({ excluded: e.target.checked })} />排除该样品的统计</label>
        <button type="submit" className="button primary-button" disabled={disabled}>保存复核</button>
      </div>
    </form>
  </details>;
}
