import type { AnalysisSettings } from "./ScientificDataWorkspace";
import type { NumericTable } from "./types";
import { numericColumns, type HeatmapSettings } from "./math";
import {
  BoundInputs,
  ChoiceField,
  ColumnSelect,
  NumberField,
  ToggleField,
} from "./WorkspaceParts";
import { DEFAULT_HEATMAP_COLORS, type RGB } from "./heatmapSurface";
import { HeatmapRGBEditor } from "./HeatmapRGBEditor";

export function ScientificTools({
  settings: s,
  table,
  tableTitles,
  update,
  onTable,
}: {
  settings: AnalysisSettings;
  table: NumericTable;
  tableTitles: string[];
  update: (patch: Partial<AnalysisSettings>) => void;
  onTable: (index: number) => void;
}) {
  const updateMap = (patch: Partial<HeatmapSettings>) =>
    update({ heatmap: { ...s.heatmap, ...patch } });
  return (
    <>
      {(tableTitles.length > 1 ||
        s.mode === "curve" ||
        s.mode === "diagnostics") && (
        <details open>
          <summary>数据表与列</summary>
          {tableTitles.length > 1 && (
            <ChoiceField
              label="数据表"
              value={s.tableIndex}
              options={tableTitles.map((title, i) => [i, title])}
              onChange={(value) => onTable(Number(value))}
            />
          )}
          {(s.mode === "curve" || s.mode === "diagnostics") && (
            <>
              {s.mode === "curve" && (
                <ColumnSelect
                  label="X列"
                  table={table}
                  value={s.x}
                  rowNumber
                  onChange={(x) => update({ x })}
                />
              )}
              <span className="numeric-note">
                {s.mode === "curve" ? "Y列" : "诊断列"}（最多6列）
              </span>
              <div className="numeric-checks">
                {numericColumns(table).map((column) => (
                  <label key={column}>
                    <input
                      type="checkbox"
                      checked={s.ys.includes(column)}
                      onChange={(event) =>
                        update({
                          ys: event.currentTarget.checked
                            ? [...s.ys, column].slice(0, 6)
                            : s.ys.filter((value) => value !== column),
                        })
                      }
                    />
                    {table.columns[column]}
                  </label>
                ))}
              </div>
            </>
          )}
        </details>
      )}
      {s.mode === "curve" && (
        <details open>
          <summary>图形与范围</summary>
          <BoundInputs
            label="X范围"
            lower={s.lower}
            upper={s.upper}
            onChange={(lower, upper) => update({ lower, upper })}
          />
          <ChoiceField
            label="图形"
            value={s.kind}
            options={[
              ["line", "折线"],
              ["scatter", "散点"],
              ["bar", "柱形"],
            ]}
            onChange={(value) =>
              update({ kind: value as AnalysisSettings["kind"] })
            }
          />
          <ToggleField
            label="OLS拟合线"
            value={s.fit}
            onChange={(fit) => update({ fit })}
          />
          <button
            type="button"
            onClick={() => update({ lower: "", upper: "" })}
          >
            恢复全范围
          </button>
        </details>
      )}
      {s.mode === "distribution" && (
        <details open>
          <summary>分布设置</summary>
          <ColumnSelect
            label="数据列"
            table={table}
            value={s.histColumn}
            onChange={(histColumn) => update({ histColumn })}
          />
          <NumberField
            label="分箱数"
            min={2}
            max={100}
            value={s.bins}
            step="1"
            onChange={(bins) => update({ bins })}
          />
          <ToggleField
            label="概率密度"
            value={s.density}
            onChange={(density) => update({ density })}
          />
          <p className="numeric-note">
            完整原始列，独立于曲线X选区。密度=计数/有效样本数/箱宽，末箱包含最大值。
          </p>
        </details>
      )}
      {s.mode === "heatmap" && (
        <>
          <details open>
            <summary>网格与聚合</summary>
            <ColumnSelect
              label="X列"
              table={table}
              value={s.heatmap.x}
              onChange={(x) => updateMap({ x })}
            />
            <ColumnSelect
              label="Y列"
              table={table}
              value={s.heatmap.y}
              onChange={(y) => updateMap({ y })}
            />
            <ChoiceField
              label="聚合"
              value={s.heatmap.aggregation}
              options={[
                ["mean", "Z均值"],
                ["count", "频数"],
                ["probability", "概率"],
              ]}
              onChange={(value) =>
                updateMap({
                  aggregation: value as HeatmapSettings["aggregation"],
                })
              }
            />
            {s.heatmap.aggregation === "mean" && (
              <ColumnSelect
                label="Z列"
                table={table}
                value={s.heatmap.z}
                onChange={(z) => updateMap({ z })}
              />
            )}
            <NumberField
              label="X网格数"
              min={2}
              max={160}
              step="1"
              value={s.heatmap.binsX}
              onChange={(binsX) => updateMap({ binsX })}
            />
            <NumberField
              label="Y网格数"
              min={2}
              max={160}
              step="1"
              value={s.heatmap.binsY}
              onChange={(binsY) => updateMap({ binsY })}
            />
          </details>
          <details open>
            <summary>平滑与色阶</summary>
            <ChoiceField
              label="显示"
              value={s.heatmap.rendering ?? "smooth"}
              options={[
                ["smooth", "平滑"],
                ["grid", "网格"],
              ]}
              onChange={(rendering) =>
                updateMap({
                  rendering: rendering as HeatmapSettings["rendering"],
                })
              }
            />
            {(s.heatmap.rendering ?? "smooth") === "smooth" && (
              <NumberField
                label="平滑强度σ"
                min={0.3}
                max={2.5}
                step="0.1"
                value={s.heatmap.smoothing ?? 1}
                onChange={(smoothing) => updateMap({ smoothing })}
              />
            )}
            <BoundInputs
              label="热图X范围"
              lower={s.heatmap.xLower}
              upper={s.heatmap.xUpper}
              onChange={(xLower, xUpper) => updateMap({ xLower, xUpper })}
            />
            <BoundInputs
              label="热图Y范围"
              lower={s.heatmap.yLower}
              upper={s.heatmap.yUpper}
              onChange={(yLower, yUpper) => updateMap({ yLower, yUpper })}
            />
            <BoundInputs
              label="色阶"
              lower={s.heatmap.colorLower}
              upper={s.heatmap.colorUpper}
              onChange={(colorLower, colorUpper) =>
                updateMap({ colorLower, colorUpper })
              }
            />
            <ChoiceField
              label="配色"
              value={s.palette}
              options={[
                ["viridis", "蓝绿黄"],
                ["blue", "白蓝"],
                ["diverging", "蓝白红"],
                ["thermal", "暖色"],
                ["custom", "自定义RGB"],
              ]}
              onChange={(palette) => update({ palette })}
            />
            <ToggleField
              label="反转色阶"
              value={s.reversePalette}
              onChange={(reversePalette) => update({ reversePalette })}
            />
            {s.palette === "custom" &&
              ["低值", "中值", "高值"].map((label, index) => (
                <HeatmapRGBEditor
                  key={label}
                  label={label}
                  value={(s.customColors ?? DEFAULT_HEATMAP_COLORS)[index]}
                  onChange={(color) => {
                    const colors = [
                      ...(s.customColors ?? DEFAULT_HEATMAP_COLORS),
                    ] as [RGB, RGB, RGB];
                    colors[index] = color;
                    update({ customColors: colors });
                  }}
                />
              ))}
            <p className="numeric-note">
              平滑仅用于显示：加权Gaussian卷积和双线性插值。CSV仍是原始网格，不进行自由能重建。
            </p>
          </details>
        </>
      )}
      {s.mode === "diagnostics" && (
        <details open>
          <summary>诊断设置</summary>
          <ChoiceField
            label="诊断"
            value={s.diagnosticMode}
            options={[
              ["overview", "数据概况"],
              ["trend", "十段趋势"],
              ["correlation", "Pearson相关性"],
            ]}
            onChange={(value) =>
              update({
                diagnosticMode: value as AnalysisSettings["diagnosticMode"],
              })
            }
          />
        </details>
      )}
    </>
  );
}
