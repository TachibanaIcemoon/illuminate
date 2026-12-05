import type { hplcSampleStatistics, HplcStatisticsRow } from "../../shared/hplc/statistics";
import { hplcStatisticsAnomaly } from "../../shared/hplc/statistics";
import { num, shortFile } from "./HplcParts";

export function HplcSampleStatistics({ table, rows }: {
  table: ReturnType<typeof hplcSampleStatistics>;
  rows: readonly HplcStatisticsRow[];
}) {
  const widths = table.headers.map((label, index) => index === 0 ? 112
    : label === "定量及质量提示" || label === "批次" ? 230
      : label === "来源文件" ? 155
        : Math.min(170, Math.max(91, 20 + Array.from(label).reduce((size, char) => size + (/[^\x20-\x7e]/u.test(char) ? 12 : 6), 0))));
  return <div className="hplc-workbook-scroll hplc-live-sheet" tabIndex={0} aria-label="按化合物分栏的样品统计表">
    <table className="hplc-workbook-grid hplc-live-grid" style={{ width: widths.reduce((sum, width) => sum + width, 0) }} aria-label="样品统计表">
      <colgroup>{widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
      <thead>
        <tr>
          <th rowSpan={2} scope="col" data-pinned="true">编号</th>
          {table.compounds.map((group, index) => <th key={group.key} colSpan={group.headers.length} scope="colgroup"
            data-band={index % 3}>{group.title}</th>)}
          <th colSpan={table.trailing.length} scope="colgroup">样品与报告核对</th>
        </tr>
        <tr>
          {table.compounds.flatMap((group, index) => group.headers.map((label, column) =>
            <th key={group.key + ":" + column} scope="col" data-band={index % 3}>{label}</th>))}
          {table.trailing.map((label) => <th key={label} scope="col">{label}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => <tr key={row.key} data-excluded={row.sample.excluded}>
          {row.values.map((value, column) => {
            const label = table.headers[column];
            if (column === 0) return <th scope="row" key={column} title={row.sample.path}
              data-pinned="true" data-review={row.sample.excluded || undefined}>{String(value ?? "—")}</th>;
            if (typeof value === "number") {
              const format = table.formats[column];
              return <td key={column} data-amount="true" title={String(value)}
                data-anomaly={hplcStatisticsAnomaly(value, format?.percentage) || undefined}>
                {format ? value.toFixed(format.digits) : num(value)}
              </td>;
            }
            if (label === "样品状态") return <td key={column}>
              <span className="hplc-state" data-state={row.sample.excluded ? "review" : "parsed"}>{value}</span>
            </td>;
            return <td key={column} data-review={label === "定量及质量提示" && !!value || undefined}
              title={value}>{label === "来源文件" && value ? shortFile(value) : value ?? ""}</td>;
          })}
        </tr>)}
      </tbody>
    </table>
  </div>;
}
