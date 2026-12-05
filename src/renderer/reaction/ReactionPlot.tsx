import { useRef, type ReactNode } from "react";
import { exportPlotPng, WorkbenchPlot } from "../scientific/WorkbenchPlot";
import type { NumericPlot, PlotPoint } from "../scientific/types";
import type { PanelProps } from "./ui";

export function ReactionPlot({ plot, name, peaks, children, controls }: {
  plot?: NumericPlot; name: string; peaks?: PlotPoint[]; children?: ReactNode;
  controls: Pick<PanelProps, "busy" | "perform" | "save">;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return <>
    <div className="rx-plot" ref={ref}>{plot ? <WorkbenchPlot plot={plot} peaks={peaks} /> : children}</div>
    <button type="button" className="button secondary-button" disabled={controls.busy} onClick={() => controls.perform(async () => {
      if (!ref.current) return;
      const png = await exportPlotPng(ref.current);
      await controls.save(name, "png", new Uint8Array(await png.arrayBuffer()));
    })}>导出 {name} PNG</button>
  </>;
}
