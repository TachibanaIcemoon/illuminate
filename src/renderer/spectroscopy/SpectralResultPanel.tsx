import type { RefObject } from "react";
import { downloadPlotText, safeExportStem } from "../molecule/plotExports";
import { WorkbenchPlot, PlotExportButtons } from "../scientific/WorkbenchPlot";
import type { InspectorPanel } from "../scientific/WorkspaceInspector";
import { numberLabel, type NumericPlot } from "../scientific/types";
import { peaksCSV, processedCSV } from "./processing";
import type {
  SpectralRecord,
  SpectralResult,
  SpectralSettings,
  Spectrum,
} from "./types";
import type { SpectralToolPanel } from "./SpectralParameters";

/** Completed results, selection controls and exports share the same chart container. */
export function SpectralResultPanel({
  selected,
  spectrum,
  index,
  selectSpectrumIndex,
  issue,
  changed,
  plot,
  result,
  settings,
  selection,
  setSelection,
  update,
  setTool,
  setPanel,
  chartRef,
  context,
  onError,
  busy,
}: {
  selected: SpectralRecord | undefined;
  spectrum: Spectrum;
  index: number;
  selectSpectrumIndex: (index: number) => void;
  issue: string;
  changed: boolean | undefined;
  plot: NumericPlot | undefined;
  result: SpectralResult | undefined;
  settings: SpectralSettings;
  selection: [number, number] | undefined;
  setSelection: (selection: [number, number] | undefined) => void;
  update: (patch: Partial<SpectralSettings>) => void;
  setTool: (tool: SpectralToolPanel) => void;
  setPanel: (panel: InspectorPanel) => void;
  chartRef: RefObject<HTMLDivElement | null>;
  context: string;
  onError: (error: string) => void;
  busy: boolean;
}) {
  return (
    <div className="numeric-content" ref={chartRef}>
      {selected && selected.spectra.length > 1 && (
        <label className="numeric-field">
          <span>谱图/扫描</span>
          <select
            value={index}
            onChange={(event) =>
              selectSpectrumIndex(Number(event.currentTarget.value))
            }
          >
            {selected.spectra.map((item, i) => (
              <option key={item.id} value={i}>
                {i + 1}. {item.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {issue && (
        <p className="numeric-error" role="alert">
          {issue}
        </p>
      )}
      {changed && (
        <p className="numeric-note">
          处理参数已更改。点击“应用处理”后更新数值结果。
        </p>
      )}
      {plot && result && (
        <>
          <WorkbenchPlot
            plot={plot}
            reverseX={settings.reverseX}
            peaks={settings.showPeaks ? result.peaks : []}
            selection={selection}
            onSelect={setSelection}
          />
          {selection && (
            <div className="numeric-row">
              <span className="numeric-note">
                选区{selection.map(numberLabel).join("…")}
              </span>
              <button
                type="button"
                onClick={() => {
                  update({
                    integrationLower: String(selection[0]),
                    integrationUpper: String(selection[1]),
                  });
                  setTool("integration");
                  setPanel("parameters");
                }}
              >
                用于积分
              </button>
              <button
                type="button"
                onClick={() => {
                  update({
                    fitLower: String(selection[0]),
                    fitUpper: String(selection[1]),
                  });
                  setTool("fit");
                  setPanel("parameters");
                }}
              >
                用于拟合
              </button>
              <button
                type="button"
                onClick={() => {
                  update({
                    lower: String(selection[0]),
                    upper: String(selection[1]),
                  });
                  setTool("preprocess");
                  setPanel("parameters");
                }}
              >
                裁剪范围
              </button>
              <button
                type="button"
                onClick={() => setSelection(undefined)}
              >
                清除选区
              </button>
            </div>
          )}
          <PlotExportButtons
            container={chartRef}
            plot={plot}
            csv={processedCSV(result)}
            summary={context}
            onError={onError}
          />
          <p className="numeric-note">
            积分范围{result.integralRange.map(numberLabel).join("…")} ·{" "}
            {result.discrete ? "强度和" : "带符号面积"}=
            {numberLabel(result.integral)} · 局部峰{result.peaks.length}
            个
          </p>
          {result.fit && (
            <p className="numeric-note">
              {result.fit.shape}单峰：中心
              {numberLabel(result.fit.center)}
              ，FWHM={numberLabel(result.fit.fwhm)}，振幅
              {numberLabel(result.fit.amplitude)}，R²=
              {numberLabel(result.fit.rSquared)}；
              {result.fit.converged ? "收敛" : "未收敛，需检查"}。
            </p>
          )}
          <div className="numeric-row">
            <h3 style={{ margin: "8px 0", fontSize: 13 }}>峰表</h3>
            <button
              type="button"
              onClick={() =>
                downloadPlotText(
                  peaksCSV(result),
                  `${safeExportStem(spectrum.title)}-峰表.csv`,
                  "text/csv;charset=utf-8",
                )
              }
            >
              峰表CSV
            </button>
          </div>
          <div className="numeric-table-wrap">
            <table className="numeric-table">
              <thead>
                <tr>
                  <th>峰位</th>
                  <th>强度</th>
                  <th>局部峰高</th>
                  <th>FWHM</th>
                </tr>
              </thead>
              <tbody>
                {result.peaks.map((peak, i) => (
                  <tr key={i}>
                    <td>{numberLabel(peak.x)}</td>
                    <td>{numberLabel(peak.y)}</td>
                    <td>{numberLabel(peak.prominence)}</td>
                    <td>{numberLabel(peak.fwhm)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {busy && (
        <p className="numeric-note" role="status">
          正在后台处理，可停止当前计算。
        </p>
      )}
      <p className="numeric-note">
        以上是实际数值信号处理，不等同于化合物鉴定、自动归属或参考谱库匹配。
      </p>
      <details>
        <summary>原始信息与处理说明</summary>
        {Object.entries(spectrum.metadata).map(([key, value]) => (
          <p className="numeric-note" key={key}>
            {key}：{value}
          </p>
        ))}
        {(result?.notes ?? spectrum.notes).map((note, i) => (
          <p className="numeric-note" key={i}>
            {note}
          </p>
        ))}
      </details>
    </div>
  );
}
