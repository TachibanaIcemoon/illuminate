import type { ReactNode } from "react";
import type { HplcFormat, HplcWarning } from "../../shared/hplc/types";

export const formatLabels: Record<HplcFormat, string> = {
  "area-percent": "Area Percent", "external-standard": "External Standard", "peak-table": "峰数据表",
  calibration: "标准曲线", spreadsheet: "电子表格", archive: "压缩归档", unidentified: "待识别",
};
export const qcLabels: Record<string, string> = {
  "parse-review": "解析待核验", "parse-failed": "峰表解析失败", "import-failed": "文件导入失败",
  "unsupported-file": "格式未支持", "sheet-reference": "表格资料", "duplicate-file": "文件重复",
  "name-mismatch": "样品编号不符", "name-mismatch-reviewed": "编号错位已确认",
  "duplicate-sample": "样品编号重复", "incomplete-sample": "样品信息不完整", "no-peaks": "报告无峰",
  "missing-dilution": "缺稀释倍数", "missing-volume": "缺反应体积", "missing-initial": "缺初始投料",
  "initial-conflict": "初始量冲突", "dilution-conflict": "稀释设置冲突",
  "invalid-peak": "人工峰号无效", "rt-outside": "保留时间异常", "rt-missing": "缺标准保留时间",
  "ambiguous-peak": "存在多个峰候选", "not-detected": "未检出", "shared-peak": "多个物质共用峰",
  "missing-curve": "标准曲线缺失", "negative-concentration": "负浓度", "concentration-disagreement": "报告与复算差异",
  "unknown-calibration-range": "范围未登记", "outside-calibration": "超出校准范围",
  "low-correlation": "相关系数不合格", "high-residual": "残差偏高",
  "missing-mw": "缺分子量", "missing-stoichiometry": "缺化学计量", "mass-balance": "物料衡算异常",
};
export const num = (value?: number) => value === undefined ? "—" : Number(value.toPrecision(8)).toString();
export const shortFile = (path: string) => path.split(/[/\\]/).at(-1) ?? path;
export const stateLabel = { matched: "匹配", "not-detected": "未检出", review: "待复核" } as const;

export function HplcTable({ header, rows, label }: { header: string[]; rows: ReactNode[][]; label: string }) {
  return <div className="hplc-table-scroll" tabIndex={0} aria-label={label}>
    <table className="hplc-table" aria-label={label}>
      <thead><tr>{header.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((cells, i) => <tr key={i}>{cells.map((cell, j) => <td key={j}>{cell ?? "—"}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}

export function HplcWarningTable({ warnings }: { warnings: HplcWarning[] }) {
  return <HplcTable label="质量控制记录" header={["类型", "样品", "来源文件", "原因", "建议"]}
    rows={warnings.map((warning) => [<span className="hplc-state" data-state={warning.severity === "error" ? "failed" : "review"}>
      {qcLabels[warning.code] ?? warning.code}</span>, warning.sample,
      <span title={warning.file}>{shortFile(warning.file)}</span>, warning.reason, warning.action])} />;
}

export function NumberField({ label, value, onChange, min, max, required }: {
  label: string; value?: number; onChange(value?: number): void; min?: number; max?: number; required?: boolean;
}) {
  return <label className="hplc-field"><span>{label}</span>
    <input type="number" value={value ?? ""} min={min} max={max} required={required} step="any"
      onChange={(event) => onChange(event.target.value === "" ? undefined : event.target.valueAsNumber)} />
  </label>;
}
