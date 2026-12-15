import { useState, useSyncExternalStore } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type { HplcBatch } from "../../shared/hplc/types";
import { Icon } from "../components/Icon";
import { formatLabels, HplcTable, shortFile } from "./HplcParts";

const states = { parsed: "已读取", review: "待复核", failed: "失败", duplicate: "重复", skipped: "保留原件" } as const;

export interface HplcImportProps {
  batch?: HplcBatch;
  dragOver: boolean;
  disabled: boolean;
  onPick(mode: "files" | "folder"): void;
  onOriginal(id: string, file: string): void;
  onReview(): void;
  onStatistics(): void;
  onPdfStats?(): void;
  onCurves?(): void;
}

export function HplcImport({
  batch, dragOver, disabled, onPick, onOriginal, onReview, onStatistics, onPdfStats, onCurves,
}: HplcImportProps) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const formatSourcePath = (rawPath: string) =>
    blindReview.enabled ? anonymizePath(rawPath) : rawPath;
  const dataFiles = batch?.files.filter((file) => file.format !== "archive") ?? [];
  const archives = batch?.files.filter((file) => file.format === "archive") ?? [];
  const visible =
    batch?.files.filter(
      (file) =>
        (!status || file.state === status) &&
        (!search.trim() ||
          formatSourcePath(file.path)
            .toLocaleLowerCase()
            .includes(search.toLocaleLowerCase().trim())),
    ) ?? [];
  const parsed = dataFiles.filter((file) => file.state === "parsed").length;
  const needsReview = dataFiles.filter((file) => file.state === "review").length;
  const failed = batch?.files.filter((file) => file.state === "failed").length ?? 0;
  const mismatches = batch?.reports.filter((report) => report.mismatched).length ?? 0;
  const formats = [...new Set(batch?.reports.map((report) => report.format) ?? [])];

  return <>
    <section className="hplc-card hplc-drop" data-drag={dragOver} data-empty={!batch}>
      <div className="hplc-drop-icon"><Icon name="import" size={25} /></div>
      <div>
        <h2>{dragOver ? "松开文件即可导入" : batch ? "导入新批次" : "导入色谱批次"}</h2>
        <p>拖入仪器报告、压缩包或文件夹，也可以从本机选择。</p>
      </div>
      <div className="hplc-actions">
        <button type="button" className="button" disabled={disabled} onClick={() => onPick("folder")}>选择文件夹</button>
        <button type="button" className="button primary-button" disabled={disabled} onClick={() => onPick("files")}>选择文件</button>
      </div>
    </section>
    {!batch && (
      <details className="focus-details hplc-import-help">
        <summary>支持的格式和处理流程</summary>
        <p>支持 ChemStation PDF、Excel 工作簿、CSV 峰表和 PNG / JPEG 校准图。可批量导入 RAR、ZIP、7z 或多层文件夹。</p>
        <p>导入后先复核样品编号和标准曲线，再查看定量结果、单份 PDF 统计或批次趋势图。</p>
      </details>
    )}
    {batch && <>
      <dl className="hplc-metrics">
        <div><dt>数据文件</dt><dd>{dataFiles.length}</dd></div>
        {archives.length > 0 && <div><dt>归档包</dt><dd>{archives.length}</dd></div>}
        <div><dt>已读取</dt><dd>{parsed}</dd></div>
        <div data-alert={needsReview > 0}><dt>待复核</dt><dd>{needsReview}</dd></div>
        <div data-alert={failed > 0}><dt>失败</dt><dd>{failed}</dd></div>
        <div><dt>样品报告</dt><dd>{batch.reports.length}</dd></div>
        <div data-alert={mismatches > 0}><dt>编号不一致</dt><dd>{mismatches}</dd></div>
      </dl>
      <section className="hplc-card">
        <div className="hplc-row hplc-section-head"><div><h2>来源文件</h2>
          {formats.length > 0 && <p>{formats.map((format) => formatLabels[format]).join(" · ")}</p>}</div>
          <div className="hplc-actions">
            <button type="button" className="button" onClick={onReview}>查看报告解析</button>
            {batch.reports.length > 0 && onPdfStats && <button type="button" className="button" onClick={onPdfStats}>单PDF统计</button>}
            {batch.reports.length > 0 && onCurves && <button type="button" className="button" onClick={onCurves}>批量统计</button>}
            {batch.reports.length > 0 && <button type="button" className="button primary-button" onClick={onStatistics}>查看样品统计表</button>}
          </div>
        </div>
        <div className="hplc-filters">
          <input type="search" aria-label="搜索来源文件" placeholder="搜索来源路径" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="筛选文件状态" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option>{Object.entries(states).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        {visible.length ? (
          <HplcTable
            label="来源文件"
            header={["来源路径", "类型", "状态", "详情", "原件"]}
            rows={visible.map((file) => {
              const displayPath = formatSourcePath(file.path);
              const slashIndex = Math.max(
                displayPath.lastIndexOf("/"),
                displayPath.lastIndexOf("\\"),
              );
              const displayDetail =
                file.detail && blindReview.enabled
                  ? anonymizeText(file.detail)
                  : file.detail;
              return [
                <span className="hplc-source-cell" title={displayPath}>
                  <span className="hplc-path">{shortFile(displayPath)}</span>
                  {slashIndex > 0 && (
                    <small className="hplc-path">
                      {displayPath.slice(0, slashIndex)}
                    </small>
                  )}
                </span>,
                formatLabels[file.format],
                <span className="hplc-state" data-state={file.state}>
                  {states[file.state]}
                </span>,
                displayDetail,
                file.sha256 && (
                  <button
                    className="button hplc-small"
                    type="button"
                    onClick={() => onOriginal(batch.id, file.id)}
                  >
                    保存副本
                  </button>
                ),
              ];
            })}
          />
        ) : (
          <p className="hplc-empty">没有符合条件的来源。</p>
        )}
      </section>
    </>}
  </>;
}
