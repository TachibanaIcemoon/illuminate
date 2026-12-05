import { useState } from "react";

import {
  downloadBlob,
  downloadPlotText,
  plotToCsv,
  plotToMarkdown,
  plotToPngBlob,
  safeExportStem,
  type MoleculePlot,
} from "../plotExports";

export function ExportButtons({ plot, stem, markdown, csv, onError }: {
  plot: MoleculePlot;
  stem: string;
  markdown?: { heading?: string; summary?: string; findings?: readonly string[] };
  csv?: string;
  onError: (message: string) => void;
}) {
  const [pngBusy, setPngBusy] = useState(false);
  const safeStem = safeExportStem(stem);
  return (
    <div className="molecule-analysis__exports" aria-label="图表导出">
      <button type="button" disabled={pngBusy} onClick={() => {
        setPngBusy(true);
        onError("");
        void plotToPngBlob(plot).then((blob) => downloadBlob(blob, `${safeStem}.png`))
          .catch((caught: unknown) => onError(caught instanceof Error ? caught.message : "无法导出 PNG。"))
          .finally(() => setPngBusy(false));
      }}>{pngBusy ? "生成 PNG…" : "PNG"}</button>
      <button type="button" onClick={() => {
        onError("");
        try {
          downloadPlotText(csv ?? plotToCsv(plot), `${safeStem}.csv`, "text/csv;charset=utf-8");
        } catch (caught) {
          onError(caught instanceof Error ? caught.message : "无法导出 CSV。");
        }
      }}>CSV</button>
      <button type="button" onClick={() => {
        onError("");
        try {
          downloadPlotText(plotToMarkdown(plot, markdown), `${safeStem}.md`, "text/markdown;charset=utf-8");
        } catch (caught) {
          onError(caught instanceof Error ? caught.message : "无法导出 Markdown。");
        }
      }}>Markdown</button>
    </div>
  );
}
