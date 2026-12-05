import { useState } from "react";
import type { HplcBatch } from "../../shared/hplc/types";
import { Icon } from "../components/Icon";
import { formatLabels, HplcTable, shortFile } from "./HplcParts";

const states = { parsed: "已读取", review: "待复核", failed: "失败", duplicate: "重复", skipped: "保留原件" } as const;

export function HplcImport({ batch, dragOver, disabled, onPick, onOriginal, onReview, onStatistics }: {
  batch?: HplcBatch; dragOver: boolean; disabled: boolean; onPick(mode: "files" | "folder"): void;
  onOriginal(id: string, file: string): void; onReview(): void; onStatistics(): void;
}) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const dataFiles = batch?.files.filter((file) => file.format !== "archive") ?? [];
  const visible = batch?.files.filter((file) => (!status || file.state === status) &&
    (!search.trim() || file.path.toLocaleLowerCase().includes(search.toLocaleLowerCase().trim()))) ?? [];
  const parsed = dataFiles.filter((file) => file.state === "parsed").length;
  const needsReview = dataFiles.filter((file) => file.state === "review").length;
  const failed = batch?.files.filter((file) => file.state === "failed").length ?? 0;
  const mismatches = batch?.reports.filter((report) => report.mismatched).length ?? 0;
  const formats = [...new Set(batch?.reports.map((report) => report.format) ?? [])];
  return <>
    <section className="hplc-card hplc-drop" data-drag={dragOver}>
      <div className="hplc-drop-icon"><Icon name="chart" size={25} /></div>
      <div><h2>导入色谱批次</h2><p>拖入文件、文件夹或压缩包。支持 PDF、RAR5、ZIP、Excel、CSV 和 PNG / JPEG。</p></div>
      <div className="hplc-actions"><button type="button" className="button" disabled={disabled} onClick={() => onPick("folder")}>选择文件夹</button>
        <button type="button" className="button primary-button" disabled={disabled} onClick={() => onPick("files")}>选择文件</button></div>
    </section>
    {batch && <>
      <dl className="hplc-metrics">
        <div><dt>数据文件</dt><dd>{dataFiles.length}</dd></div><div><dt>已读取</dt><dd>{parsed}</dd></div>
        <div data-alert={needsReview > 0}><dt>待复核</dt><dd>{needsReview}</dd></div>
        <div data-alert={failed > 0}><dt>失败</dt><dd>{failed}</dd></div><div><dt>样品报告</dt><dd>{batch.reports.length}</dd></div>
        <div data-alert={mismatches > 0}><dt>编号不一致</dt><dd>{mismatches}</dd></div>
      </dl>
      <section className="hplc-card">
        <div className="hplc-row hplc-section-head"><div><h2>来源文件</h2>
          {formats.length > 0 && <p>{formats.map((format) => formatLabels[format]).join(" · ")}</p>}</div>
          <div className="hplc-actions">
            <button type="button" className="button" onClick={onReview}>查看报告解析</button>
            {batch.reports.length > 0 && <button type="button" className="button primary-button" onClick={onStatistics}>查看样品统计表</button>}
          </div>
        </div>
        <div className="hplc-filters">
          <input type="search" aria-label="搜索来源文件" placeholder="搜索来源路径" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="筛选文件状态" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option>{Object.entries(states).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        {visible.length ? <HplcTable label="来源文件" header={["来源路径", "类型", "状态", "详情", "原件"]}
          rows={visible.map((file) => [
            <span className="hplc-source-cell" title={file.path}><span className="hplc-path">{shortFile(file.path)}</span>
              {file.path.includes("/") && <small className="hplc-path">{file.path.slice(0, file.path.lastIndexOf("/"))}</small>}
            </span>, formatLabels[file.format],
            <span className="hplc-state" data-state={file.state}>{states[file.state]}</span>, file.detail,
            file.sha256 && <button className="button hplc-small" type="button" onClick={() => onOriginal(batch.id, file.id)}>保存副本</button>,
          ])} /> : <p className="hplc-empty">没有符合条件的来源。</p>}
      </section>
    </>}
  </>;
}
