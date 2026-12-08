import { useMemo, useState } from "react";
import { PHOTOREACTION_CONDITION_NOTE, photoreactionAnalyteKey } from "../../shared/hplc/photoreaction-presets";
import type { hplcSampleStatistics, HplcStatisticsRow, HplcStatisticValue } from "../../shared/hplc/statistics";
import { hplcStatisticsAnomaly } from "../../shared/hplc/statistics";
import { hplcStatisticsMetrics } from "../../shared/hplc/statistics-layout";
import { compoundKey, sampleNameFromPath } from "../../shared/hplc/types";
import { num, shortFile } from "./HplcParts";

export type SubstrateMetricMode = "both" | "remaining" | "conversion";

export interface HplcSampleStatisticsProps {
  table: ReturnType<typeof hplcSampleStatistics>;
  rows: readonly HplcStatisticsRow[];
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

export function HplcSampleStatistics({ table, rows, conditionNotes, onInspectReport }: HplcSampleStatisticsProps) {
  const [substrateMode, setSubstrateMode] = useState<SubstrateMetricMode>("both");
  const originalSampleCol = useMemo(() => table.headers.indexOf("报告原编号"), [table.headers]);
  const fileSampleCol = useMemo(() => table.headers.indexOf("文件名编号"), [table.headers]);
  const bannerNote = useMemo(() => inferBannerNote(conditionNotes, table, rows), [conditionNotes, table, rows]);
  const batchNote = table.batchNote?.trim();
  const idHeading = table.leading[0] || "编号";

  const hasSubstrateToggle = useMemo(() => table.compounds.some((group) =>
    group.role === "substrate" || group.columns.some((col) => col.metric === "remaining" || col.metric === "conversion")),
  [table.compounds]);

  const layout = useMemo(() => {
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
              label: substrateMode === "both" ? "转化率 (%)" : "转化率 conversion (%)",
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
              label: substrateMode === "conversion" ? "转化率 conversion (%)" : (colDef.label || "转化率 (%)"),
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

    return { columns: [...columns, ...trailingColumns], compoundGroups, trailingSpan: trailingColumns.length };
  }, [table, substrateMode, hasSubstrateToggle]);

  const rowIdentities = useMemo(
    () => rows.map((row) => resolveRowIdentity(row, originalSampleCol, fileSampleCol)),
    [rows, originalSampleCol, fileSampleCol],
  );
  const anyMismatch = rowIdentities.some((item) => item.mismatched);

  const firstColWidth = Math.max(
    batchNote ? 195 : 128,
    126 + (onInspectReport ? 82 : 0) + (anyMismatch ? 186 : 0),
  );
  const widths = [
    firstColWidth,
    ...layout.columns.map((col) => {
      if (col.label === "定量及质量提示" || col.label === "批次") return 230;
      if (col.label === "来源文件") return 165;
      if (col.substrateToggle) return col.label.includes("conversion") ? 156 : 122;
      const textWidth = 22 + Array.from(col.label).reduce((size, char) => size + (/[^\x20-\x7e]/u.test(char) ? 12 : 6.5), 0);
      return Math.min(182, Math.max(96, Math.ceil(textWidth)));
    }),
  ];

  const cycleSubstrateMode = () => {
    setSubstrateMode((prev) => prev === "both" ? "remaining" : prev === "remaining" ? "conversion" : "both");
  };

  return <div>
    {(bannerNote || hasSubstrateToggle) && (
      <div
        className="hplc-row"
        style={{
          marginTop: 8,
          padding: "8px 12px",
          border: "1px solid #d1dbe8",
          borderRadius: 10,
          background: "linear-gradient(90deg, #f4f8fc, #ffffff)",
          color: "#18283a",
          gap: "8px 14px",
        }}
      >
        {bannerNote ? (
          <div style={{ flex: "1 1 360px", minWidth: 0, lineHeight: 1.45 }}>
            <strong style={{ color: "#1d4773", marginRight: 6 }}>二苯甲酮光反应的结果统计</strong>
            <span style={{ color: "#34495e", fontSize: 12 }}>
              {bannerNote.replace(/^二苯甲酮光反应的结果统计\s*/u, "")}
            </span>
          </div>
        ) : <span style={{ color: "#34495e", fontSize: 12, fontWeight: 600 }}>按化合物分栏定量汇总</span>}
        {hasSubstrateToggle && (
          <div
            className="hplc-tabs hplc-workbook-source"
            role="group"
            aria-label="底物剩余量与转化率切换"
            style={{ margin: 0, flex: "0 0 auto" }}
          >
            <button type="button" className="hplc-small" aria-pressed={substrateMode === "remaining"}
              onClick={() => setSubstrateMode("remaining")}>剩余量 (%)</button>
            <button type="button" className="hplc-small" aria-pressed={substrateMode === "conversion"}
              onClick={() => setSubstrateMode("conversion")}>转化率 conversion (%)</button>
            <button type="button" className="hplc-small" aria-pressed={substrateMode === "both"}
              onClick={() => setSubstrateMode("both")}>同时显示</button>
          </div>
        )}
      </div>
    )}
    <div className="hplc-workbook-scroll hplc-live-sheet" tabIndex={0} aria-label="按化合物分栏的样品统计表">
      <table className="hplc-workbook-grid hplc-live-grid" style={{ width: widths.reduce((sum, width) => sum + width, 0) }} aria-label="样品统计表">
        <colgroup>{widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
        <thead>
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
                {col.substrateToggle ? (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap", justifyContent: "center" }}>
                    <span>{col.label}</span>
                    {substrateMode !== "both" && (
                      <button
                        type="button"
                        onClick={cycleSubstrateMode}
                        title="点击切换 剩余量 (%) / 转化率 conversion (%) / 同时显示"
                        style={{
                          padding: "0 5px",
                          minHeight: 18,
                          fontSize: 10.5,
                          lineHeight: 1.35,
                          borderRadius: 5,
                          border: "1px solid #9ab8d9",
                          background: "#ffffff",
                          color: "#1d5494",
                          cursor: "pointer",
                        }}
                      >
                        ⇄ 切换
                      </button>
                    )}
                  </span>
                ) : col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => {
            const identity = rowIdentities[rowIndex];
            const sampleText = String(row.values[0] ?? "—");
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
                      {onInspectReport && row.sample.fileID ? (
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
                    {onInspectReport && row.sample.fileID && (
                      <button
                        type="button"
                        className="button hplc-small"
                        style={{ minHeight: 21, padding: "1px 7px", fontSize: 11, lineHeight: 1.2, flex: "0 0 auto" }}
                        onClick={() => onInspectReport(row.sample.fileID)}
                      >
                        单PDF分析
                      </button>
                    )}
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
    </div>
  </div>;
}
