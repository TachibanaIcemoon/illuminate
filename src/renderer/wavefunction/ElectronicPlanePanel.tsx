import { useEffect, useRef, useState } from "react";
import {
  unitTitles,
  type ElectronicVolume,
  type PlaneSample,
} from "../../shared/wavefunction";
import { downloadPNG, runWavefunctionWorker } from "./documents";
import { downloadText } from "../utils/download";
import { SlicePlot, PlanePlot } from "./FieldPlots";
import { PotentialPanel } from "./PotentialPanel";
interface Props {
  volume: ElectronicVolume;
  field: number;
  filename: string;
  mode: "slice" | "average";
  onError: (message: string) => void;
}
export function ElectronicPlanePanel({
  volume,
  field,
  filename,
  mode,
  onError: setError,
}: Props) {
  const [axis, setAxis] = useState(2),
    [index, setIndex] = useState(0),
    [stats, setStats] = useState<{ planes: PlaneSample[] }>(),
    sliceRef = useRef<HTMLCanvasElement>(null),
    planeRef = useRef<HTMLCanvasElement>(null),
    selectedField = volume.fields[field];
  useEffect(() => {
    const c = new AbortController();
    setStats(undefined);
    void runWavefunctionWorker<{ planes: PlaneSample[] }>(
      { action: "analyze", volume, field, axis },
      c.signal,
    )
      .then((r) => {
        if (!c.signal.aborted) setStats(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(String(e));
      });
    return () => c.abort();
  }, [volume, field, axis, setError]);
  const exportData = async (format: "plane" | "slice") => {
    try {
      const text = await runWavefunctionWorker<string>({
        action: "export",
        volume,
        field,
        axis,
        index,
        format,
      });
      downloadText(
        filename + "-" + format + ".csv",
        text,
        "text/csv;charset=utf-8",
      );
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <div className="wf-scroll">
      <div className="wf-controls">
        <label>
          晶格面法向
          <select
            value={axis}
            onChange={(e) => {
              setAxis(Number(e.target.value));
              setIndex(0);
            }}
          >
            {["a", "b", "c"].map((a, i) => (
              <option key={a} value={i}>
                垂直{a}方向相对晶格面
              </option>
            ))}
          </select>
        </label>
        {mode === "slice" && (
          <label>
            网格层 {index}
            <input
              type="range"
              min={0}
              max={volume.dimensions[axis] - 1}
              value={index}
              onChange={(e) => setIndex(Number(e.target.value))}
            />
          </label>
        )}
        <button
          className="button"
          onClick={() => exportData(mode === "slice" ? "slice" : "plane")}
        >
          导出CSV
        </button>
        <button
          className="button"
          onClick={() =>
            downloadPNG(
              filename + "-" + mode,
              (mode === "slice" ? sliceRef : planeRef).current?.toDataURL(
                "image/png",
              ),
            )
          }
        >
          导出PNG
        </button>
      </div>
      {mode === "slice" ? (
        <SlicePlot
          volume={volume}
          field={field}
          axis={axis}
          index={index}
          canvasRef={sliceRef}
        />
      ) : (
        <PlanePlot
          points={stats?.planes ?? []}
          title={selectedField.title}
          unit={unitTitles[selectedField.unit]}
          canvasRef={planeRef}
        />
      )}
      <p className="wf-hint">
        {mode === "slice"
          ? "显示原网格节点值，保持晶格夹角；CSV保留每个样点真实笛卡尔坐标。"
          : "横坐标为相邻晶格面法向距离，不把斜晶胞基矢长度当法向间距。"}
      </p>
      {mode === "average" && selectedField.kind === "potential" && (
        <PotentialPanel
          key={field + ":" + axis}
          volume={volume}
          field={field}
          axis={axis}
          filename={filename}
          onError={setError}
        />
      )}
    </div>
  );
}
