import { useMemo } from "react";
import { PHOTOREACTION_CONDITION_NOTE, photoreactionAnalyteKey } from "../../shared/hplc/photoreaction-presets";
import type { hplcSampleStatistics, HplcStatisticsRow, HplcStatisticValue } from "../../shared/hplc/statistics";
import { hplcStatisticsAnomaly } from "../../shared/hplc/statistics";
import { hplcStatisticsMetrics } from "../../shared/hplc/statistics-layout";
import { compoundKey, sampleNameFromPath } from "../../shared/hplc/types";
import type { ExportCell, ExportSheet } from "./sheetExport";
import { num, shortFile } from "./HplcParts";

export type SubstrateMetricMode = "both" | "remaining" | "conversion";

export interface HplcSampleStatisticsProps {
  table: ReturnType<typeof hplcSampleStatistics>;
  rows: readonly HplcStatisticsRow[];
  layout: ReturnType<typeof sampleLayout>;
  conditionNotes?: string;
  onInspectReport?: (fileID: string) => void;
}

interface BandStyle {
  band: "0" | "1" | "2";
  headerFill: string;
  subFill: string;
}

interface RenderColumn {
  key: string;
  label: string;
  groupKey?: string;
  band?: BandStyle;
  substrateToggle?: "remaining" | "conversion";
  format?: { digits: number; percentage?: boolean };
  getValue(row: HplcStatisticsRow): HplcStatisticValue;
}

const BAND_STYLES: Record<"benzhydrol" | "benzophenone" | "benzopinacole", BandStyle> = {
  benzhydrol: { band: "1", headerFill: "#fff2cc", subFill: "#fff7df" },
  benzophenone: { band: "0", headerFill: "#deebf7", subFill: "#eaf3fb" },
  benzopinacole: { band: "2", headerFill: "#fbe5d6", subFill: "#fdf0e7" },
};

const FALLBACK_BANDS: readonly BandStyle[] = [
  BAND_STYLES.benzhydrol,
  BAND_STYLES.benzophenone,
  BAND_STYLES.benzopinacole,
];

function resolveBand(compound: string, title: string, role: string | undefined, index: number): BandStyle {
  const key = photoreactionAnalyteKey(compound) ?? photoreactionAnalyteKey(title);
  if (key) return BAND_STYLES[key];
  if (role === "substrate") return BAND_STYLES.benzophenone;
  return FALLBACK_BANDS[index % FALLBACK_BANDS.length];
}

function inferBannerNote(
  explicit: string | undefined,
  table: ReturnType<typeof hplcSampleStatistics>,
  rows: readonly HplcStatisticsRow[],
): string | undefined {
  const direct = explicit?.trim() || table.notes?.trim() || table.template?.notes?.trim();
  if (direct) return direct;
  const keys = new Set(table.compounds.map((group) => photoreactionAnalyteKey(group.compound) ?? photoreactionAnalyteKey(group.title)));
  if (keys.has("benzhydrol") && keys.has("benzophenone") && keys.has("benzopinacole") &&
      rows.some((row) => row.sample.initialMmol !== undefined && Math.abs(row.sample.initialMmol - 0.2) < 0.005)) {
    return PHOTOREACTION_CONDITION_NOTE;
  }
  return undefined;
}

function resolveRowIdentity(row: HplcStatisticsRow, originalSampleCol: number, fileSampleCol: number) {
  const fromFileCol = fileSampleCol >= 0 && typeof row.values[fileSampleCol] === "string"
    ? row.values[fileSampleCol]
    : undefined;
  const fileSample = (fromFileCol || sampleNameFromPath(row.sample.path)).trim();
  const sampleWithExtra = row.sample as { originalSample?: string };
  const fromTable = originalSampleCol >= 0 && typeof row.values[originalSampleCol] === "string"
    ? row.values[originalSampleCol]
    : undefined;
  const internalSample = (sampleWithExtra.originalSample ?? fromTable ?? row.sample.sample ?? "").trim();
  const isTabularSource = /\.(?:csv|xlsx?|tsv)$/iu.test(row.sample.path);
  const mismatched = Boolean(!isTabularSource && fileSample && internalSample && compoundKey(fileSample) !== compoundKey(internalSample));
  return { fileSample, internalSample, mismatched };
}

export function sampleLayout(table:HplcSampleStatisticsProps["table"], substrateMode:SubstrateMetricMode) {
  const hasSubstrateToggle = table.compounds.some((group) =>
    group.role === "substrate" || group.columns.some((col) => col.metric === "remaining" || col.metric === "conversion"));

  const columns: RenderColumn[] = [];
  const compoundGroups: { key: string; title: string; band: BandStyle; span: number }[] = [];
  let rawIndex = 1; // index 0 is leading sample ID

  for (const [groupIndex, group] of table.compounds.entries()) {
    const band = resolveBand(group.compound, group.title, group.role, groupIndex);
    const isSubstrate = group.role === "substrate" ||
      group.columns.some((col) => col.metric === "remaining" || col.metric === "conversion");
    const hasRemaining = group.columns.some((col) => col.metric === "remaining");
    const hasConversion = group.columns.some((col) => col.metric === "conversion");
    let span = 0;

    for (let colIdx = 0; colIdx < group.columns.length; colIdx++) {
      const colDef = group.columns[colIdx];
      const rawHeader = group.headers[colIdx];
      const sourceCol = rawIndex++;

      if (isSubstrate && colDef.metric === "remaining") {
        if (substrateMode === "remaining" || substrateMode === "both") {
          columns.push({
            key: `${group.key}:remaining`,
            label: colDef.label || "剩余量 (%)",
            groupKey: group.key,
            band,
            substrateToggle: "remaining",
            format: hplcStatisticsMetrics.remaining,
            getValue: (row) => row.sample.remainingPct ??
              (typeof row.values[sourceCol] === "number" ? row.values[sourceCol] : undefined),
          });
          span++;
        }
        if (!hasConversion && (substrateMode === "conversion" || substrateMode === "both")) {
          columns.push({
            key: `${group.key}:conversion-synth`,
            label: substrateMode === "both" ? "转化率 (%)" : "转化率 (%)",
            groupKey: group.key,
            band,
            substrateToggle: "conversion",
            format: hplcStatisticsMetrics.conversion,
            getValue: (row) => row.sample.conversionPct,
          });
          span++;
        }
        continue;
      }

      if (isSubstrate && colDef.metric === "conversion") {
        if (!hasRemaining && (substrateMode === "remaining" || substrateMode === "both")) {
          columns.push({
            key: `${group.key}:remaining-synth`,
            label: "剩余量 (%)",
            groupKey: group.key,
            band,
            substrateToggle: "remaining",
            format: hplcStatisticsMetrics.remaining,
            getValue: (row) => row.sample.remainingPct,
          });
          span++;
        }
        if (substrateMode === "conversion" || substrateMode === "both") {
          columns.push({
            key: `${group.key}:conversion`,
            label: substrateMode === "conversion" ? "转化率 (%)" : (colDef.label || "转化率 (%)"),
            groupKey: group.key,
            band,
            substrateToggle: "conversion",
            format: hplcStatisticsMetrics.conversion,
            getValue: (row) => row.sample.conversionPct ??
              (typeof row.values[sourceCol] === "number" ? row.values[sourceCol] : undefined),
          });
          span++;
        }
        continue;
      }

      const displayLabel = colDef.metric === "mass" && !colDef.label ? "折算为反应液里总质量" : rawHeader;
      columns.push({
        key: `${group.key}:${colIdx}`,
        label: displayLabel,
        groupKey: group.key,
        band,
        format: table.formats[sourceCol],
        getValue: (row) => row.values[sourceCol],
      });
      span++;
    }

    if (span > 0) compoundGroups.push({ key: group.key, title: group.title, band, span });
  }

  const trailingColumns: RenderColumn[] = [];
  for (const label of table.trailing) {
    const sourceCol = rawIndex++;
    if (label === "转化率 (%)" && hasSubstrateToggle) continue;
    if (label === "报告原编号" || label === "文件名编号") continue;
    trailingColumns.push({
      key: `trailing:${label}`,
      label,
      format: table.formats[sourceCol],
      getValue: (row) => row.values[sourceCol],
    });
  }

  return { columns: [...columns, ...trailingColumns], compoundGroups, trailingSpan: trailingColumns.length, hasSubstrateToggle };
}

// Excel and the visible table use the very same projected columns and row order.
export function sampleExportSheet(table:HplcSampleStatisticsProps["table"], layout:ReturnType<typeof sampleLayout>,
  rows:readonly HplcStatisticsRow[], notes?:string):ExportSheet {
  const count=layout.columns.length+1;
  const title=inferBannerNote(notes,table,rows) || "HPLC 样品统计表";
  const id=table.leading[0]||"编号";
  const upper:ExportCell[]=[{column:0,text:table.batchNote||id,rows:table.batchNote?1:2}];
  const lower:ExportCell[]=table.batchNote?[{column:0,text:id}]:[];
  let start=1;
  for(const group of layout.compoundGroups){
    upper.push({column:start,text:group.title,columns:group.span,fill:group.band.headerFill});
    start+=group.span;
  }
  if(layout.trailingSpan) upper.push({column:start,text:"样品与报告核对",columns:layout.trailingSpan});
  layout.columns.forEach((c,i)=>lower.push({column:i+1,text:c.label,fill:c.band?.subFill}));
  const data=rows.map(row=>[
    {column:0,text:String(row.values[0]??"")},
    ...layout.columns.map((c,index):ExportCell=>{
      const value=c.getValue(row);
      const column=index+1;
      if(typeof value!=="number")return {column,text:value===undefined?"":c.label==="来源文件"?shortFile(value):value};
      const d=c.format?.digits;
      return {column,text:"",value,numberFormat:d===undefined?"General":d?"0."+"0".repeat(d):"0",
        highlight:hplcStatisticsAnomaly(value,c.format?.percentage)};
    }),
  ]);
  return {name:"样品统计表",headingRows:3,widths:[185,...layout.columns.map(c=>Math.max(112, Math.min(290,c.label.length*14+24)))],
    rows:[[{column:0,text:title,columns:count,fill:"#F4F8FC"}],upper,lower,...data]};
}

export function HplcSampleStatistics({ table, rows, layout, conditionNotes, onInspectReport }: HplcSampleStatisticsProps) {
  const originalSampleCol = useMemo(() => table.headers.indexOf("报告原编号"), [table.headers]);
  const fileSampleCol = useMemo(() => table.headers.indexOf("文件名编号"), [table.headers]);
  const bannerNote = useMemo(() => inferBannerNote(conditionNotes, table, rows), [conditionNotes, table, rows]);
  const batchNote = table.batchNote?.trim();
  const idHeading = table.leading[0] || "编号";

  const rowIdentities = useMemo(
    () => rows.map((row) => resolveRowIdentity(row, originalSampleCol, fileSampleCol)),
    [rows, originalSampleCol, fileSampleCol],
  );
  const anyMismatch = rowIdentities.some((item) => item.mismatched);

  const firstColWidth = Math.max(
    batchNote ? 195 : 128,
    132 + (anyMismatch ? 186 : 0),
  );
  const widths = [
    firstColWidth,
    ...layout.columns.map((col) => {
      if (col.label === "定量及质量提示" || col.label === "批次") return 230;
      if (col.label === "来源文件") return 165;
      if (col.substrateToggle) return 112;
      const textWidth = 22 + Array.from(col.label).reduce((size, char) => size + (/[^\x20-\x7e]/u.test(char) ? 12 : 6.5), 0);
      return Math.min(182, Math.max(96, Math.ceil(textWidth)));
    }),
  ];


  return <div className="hplc-workbook-scroll hplc-live-sheet" tabIndex={0} aria-label="按化合物分栏的样品统计表">
      <table className="hplc-workbook-grid hplc-live-grid" style={{ width: widths.reduce((sum, width) => sum + width, 0) }} aria-label="样品统计表">
        <colgroup>{widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
        <thead>
          {bannerNote && <tr data-title="true"><th title={bannerNote} colSpan={widths.length}><span className="hplc-sheet-title">{bannerNote}</span></th></tr>}
          <tr>
            {batchNote ? (
              <th scope="col" data-pinned="true" title={batchNote}
                style={{ backgroundColor: "#f4f8fc", color: "#34495e", fontSize: 11.5, fontWeight: 550 }}>
                {batchNote}
              </th>
            ) : (
              <th rowSpan={2} scope="col" data-pinned="true" style={{ backgroundColor: "#d9e1ec", color: "#18283a" }}>{idHeading}</th>
            )}
            {layout.compoundGroups.map((group) => (
              <th
                key={group.key}
                colSpan={group.span}
                scope="colgroup"
                data-band={group.band.band}
                style={{ backgroundColor: group.band.headerFill, color: "#18283a", borderInlineEnd: "1px solid #d1dbe8" }}
              >
                {group.title}
              </th>
            ))}
            {layout.trailingSpan > 0 && (
              <th colSpan={layout.trailingSpan} scope="colgroup" style={{ backgroundColor: "#e9eff7", color: "#18283a" }}>
                样品与报告核对
              </th>
            )}
          </tr>
          <tr>
            {batchNote && (
              <th scope="col" data-pinned="true" style={{ backgroundColor: "#d9e1ec", color: "#18283a" }}>{idHeading}</th>
            )}
            {layout.columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                data-band={col.band?.band}
                style={col.band ? { backgroundColor: col.band.subFill, color: "#18283a" } : undefined}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const identity = rowIdentities[rowIndex];
            const sampleText = String(row.values[0] ?? "—");
            const canInspect=onInspectReport && row.sample.fileID && /\.pdf$/i.test(row.sample.path);
            return (
              <tr key={row.key} data-excluded={row.sample.excluded}>
                <th
                  scope="row"
                  title={identity.mismatched
                    ? `文件名: ${identity.fileSample} ≠ 报告内部 Sample Name: ${identity.internalSample} (${row.sample.path})`
                    : row.sample.path}
                  data-pinned="true"
                  data-review={row.sample.excluded || identity.mismatched || undefined}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, overflow: "hidden" }}>
                      {canInspect && onInspectReport ? (
                        <button
                          type="button"
                          onClick={() => onInspectReport(row.sample.fileID)}
                          style={{
                            padding: 0,
                            minHeight: 0,
                            border: 0,
                            background: "transparent",
                            color: "inherit",
                            font: "inherit",
                            fontWeight: 600,
                            textDecoration: "underline",
                            textUnderlineOffset: 2,
                            cursor: "pointer",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                          title={`点击查看 ${sampleText} 的单 PDF 统计分析`}
                        >
                          {sampleText}
                        </button>
                      ) : (
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{sampleText}</span>
                      )}
                      {identity.mismatched && (
                        <span
                          className="hplc-state"
                          data-state="failed"
                          style={{ flex: "0 0 auto", padding: "1px 6px", fontSize: 10.5, fontWeight: 600 }}
                          title={`PDF 文件名样品编号 (${identity.fileSample}) 与报告内部 Sample Name (${identity.internalSample}) 不一致`}
                        >
                          文件名: {identity.fileSample} ≠ 内部: {identity.internalSample}
                        </span>
                      )}
                    </div>
                  </div>
                </th>
                {layout.columns.map((col) => {
                  const value = col.getValue(row);
                  if (typeof value === "number") {
                    const format = col.format;
                    return (
                      <td
                        key={col.key}
                        data-amount="true"
                        title={String(value)}
                        data-anomaly={hplcStatisticsAnomaly(value, format?.percentage) || undefined}
                      >
                        {format ? value.toFixed(format.digits) : num(value)}
                      </td>
                    );
                  }
                  if (col.label === "样品状态") {
                    return (
                      <td key={col.key}>
                        <span className="hplc-state" data-state={row.sample.excluded ? "review" : "parsed"}>{value ?? "—"}</span>
                      </td>
                    );
                  }
                  return (
                    <td
                      key={col.key}
                      data-review={col.label === "定量及质量提示" && !!value || undefined}
                      title={typeof value === "string" ? value : undefined}
                    >
                      {col.label === "来源文件" && typeof value === "string" ? shortFile(value) : value ?? "—"}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
  </div>;
}
