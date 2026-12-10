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

const supportedFormats = [
  ".rar (RAR4 / RAR5)",
  ".zip / .7z 压缩包",
  "文件夹递归导入",
  "ChemStation PDF 报告",
  "Excel (.xlsx / .xls) 统计模板",
  "CSV 峰表 · PNG / JPEG 校准图",
] as const;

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
    <section className="hplc-card hplc-drop" data-drag={dragOver}>
      <div className="hplc-drop-icon"><Icon name="chart" size={25} /></div>
      <div>
        <h2>导入色谱批次</h2>
        <p>拖入 RAR/ZIP 压缩包即可自动完成批量解包、内置表格汇总、单 PDF 统计与自然语言生图。</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }} aria-label="支持导入的文件格式">
          {supportedFormats.map((item) => (
            <span
              key={item}
              className="hplc-state"
              style={{ fontSize: 11.5, padding: "2px 8px" }}
            >
              {item}
            </span>
          ))}
        </div>
      </div>
      <div className="hplc-actions">
        <button type="button" className="button" disabled={disabled} onClick={() => onPick("folder")}>选择文件夹</button>
        <button type="button" className="button primary-button" disabled={disabled} onClick={() => onPick("files")}>选择文件</button>
      </div>
    </section>
    {!batch && (
      <section className="hplc-card" aria-label="快速上手流程">
        <div className="hplc-section-head">
          <h2>一键批处理流程</h2>
          <p>支持直接拖入完整实验归档（如 2024 / 2025 秋季光反应 `.rar`、`.zip`、`.7z` 或多层目录），自动识别外标曲线、光反应参数与实验分组。</p>
        </div>
        <dl className="hplc-meta" style={{ marginBottom: 0 }}>
          <div><dt>1 · 自动解包与解析</dt><dd>解包 RAR4 / RAR5 / ZIP / 7z，提取 ChemStation 外标法与面积归一法 PDF 及 Excel 模板</dd></div>
          <div><dt>2 · 内置多级统计表</dt><dd>按化合物自动分栏计算进样浓度、反应液总质量、产率、底物剩余量与转化率</dd></div>
          <div><dt>3 · 单 PDF 深度统计</dt><dd>逐份重构色谱峰形、理论塔板数、分离度、物料衡算闭合度与组内 Z-score 诊断</dd></div>
          <div><dt>4 · 自然语言生图</dt><dd>支持中文自然语言描述（接入 DeepSeek 或本地解析）一键绘制产率与转化率变化曲线</dd></div>
        </dl>
      </section>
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
            {batch.reports.length > 0 && onCurves && <button type="button" className="button" onClick={onCurves}>数据曲线</button>}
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
