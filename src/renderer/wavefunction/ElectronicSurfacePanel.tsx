import { useEffect, useRef, useState } from "react";
import {
  unitTitles,
  BOHR,
  type ElectronicVolume,
  type ElectronicAtom,
  type ElectronicReport,
} from "../../shared/wavefunction";
import { downloadPNG, runWavefunctionWorker } from "./documents";
import {
  WavefunctionScene,
  type WavefunctionSceneHandle,
} from "./WavefunctionScene";
import type { SurfacePair } from "./geometry";
interface Props {
  volume?: ElectronicVolume;
  atoms?: ElectronicAtom[];
  field: number;
  report?: ElectronicReport;
  filename: string;
  busy: boolean;
  onExportCube: () => void;
  stats?: { min: number; max: number };
}
export function ElectronicSurfacePanel({
  volume,
  atoms,
  field,
  report,
  filename,
  busy,
  onExportCube,
  stats,
}: Props) {
  const [level, setLevel] = useState(0.02),
    [stride, setStride] = useState(2),
    [signed, setSigned] = useState(true),
    [mapped, setMapped] = useState(-1),
    [opacity, setOpacity] = useState(0.7),
    [surfaces, setSurfaces] = useState<SurfacePair>(),
    [surfaceBusy, setSurfaceBusy] = useState(false),
    [surfaceError, setSurfaceError] = useState("");
  const sceneRef = useRef<WavefunctionSceneHandle>(null),
    selectedField = volume?.fields[field];
  useEffect(() => {
    if (!stats || !selectedField || !volume) return;
    const { min, max } = stats;
    let initial =
      min < 0 && max > 0
        ? Math.max(Math.abs(min), Math.abs(max)) * 0.15
        : min + (max - min) * 0.35;
    if (selectedField.kind === "elf" && min < 0.5 && max > 0.5) initial = 0.5;
    if (selectedField.kind === "orbital") {
      const orbitalLevel = 0.03 / BOHR ** 1.5;
      if (min < -orbitalLevel || max > orbitalLevel) initial = orbitalLevel;
    } else if (!volume.periodic && selectedField.kind === "density") {
      const densityLevel = 0.001 / BOHR ** 3;
      if (min < densityLevel && max > densityLevel) initial = densityLevel;
    }
    setLevel(initial);
    setSigned(min < 0 && max > 0);
  }, [stats, selectedField, volume]);
  useEffect(() => {
    if (!volume || !selectedField) return;
    const c = new AbortController();
    setSurfaces(undefined);
    setSurfaceError("");
    setSurfaceBusy(true);
    const timer = setTimeout(() => {
      void runWavefunctionWorker<SurfacePair>(
        {
          action: "surface",
          volume,
          field,
          level,
          stride,
          signed,
          mappedField: mapped < 0 ? undefined : mapped,
        },
        c.signal,
      )
        .then((r) => {
          if (!c.signal.aborted) setSurfaces(r);
        })
        .catch((e) => {
          if (!c.signal.aborted)
            setSurfaceError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (!c.signal.aborted) setSurfaceBusy(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [volume, field, selectedField, level, stride, signed, mapped]);
  return (
    <>
      <div className="wf-controls">
        <label>
          等值
          <input
            type="number"
            step="any"
            value={level}
            onChange={(e) => setLevel(Number(e.target.value))}
          />
        </label>
        <label>
          预览步长
          <select
            value={stride}
            onChange={(e) => setStride(Number(e.target.value))}
          >
            {[1, 2, 3, 4, 6, 8, 12, 16, 32, 64].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={signed}
            onChange={(e) => setSigned(e.target.checked)}
          />
          显示±等值面
        </label>
        <label>
          透明度
          <input
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
        </label>
        {volume && volume.fields.length > 1 && (
          <label>
            表面着色
            <select
              value={mapped}
              onChange={(e) => setMapped(Number(e.target.value))}
            >
              <option value={-1}>正蓝 / 负红</option>
              {volume.fields.map((f, i) => (
                <option key={f.id} value={i}>
                  {f.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="button" onClick={() => sceneRef.current?.reset()}>
          重置视角
        </button>
        <button
          className="button"
          onClick={() =>
            downloadPNG(filename + "-surface", sceneRef.current?.capturePNG())
          }
        >
          导出PNG
        </button>
        {volume && (
          <button className="button" disabled={!!busy} onClick={onExportCube}>
            导出选中场Cube
          </button>
        )}
      </div>
      <WavefunctionScene
        ref={sceneRef}
        volume={volume}
        atoms={atoms}
        surfaces={surfaces}
        opacity={opacity}
        report={report}
      />
      <div className="wf-caption">
        {surfaceBusy
          ? "正在计算等值面…"
          : surfaceError || surfaces
            ? surfaceError ||
              `等值 ${surfaces!.level.toPrecision(5)}：${surfaces!.positive.triangles}三角形 / ${surfaces!.positive.area.toPrecision(6)} Å²${surfaces!.negative ? "；反号等值面 " + surfaces!.negative.triangles + "三角形" : ""}`
            : "拖动旋转，滚轮缩放。"}
        {surfaces?.mappedRange && (
          <span>
            {" "}
            · 着色色标{" "}
            {surfaces.mappedRange.map((n) => n.toPrecision(5)).join(" → ")}{" "}
            {volume && unitTitles[volume.fields[mapped].unit]}
          </span>
        )}
        {!volume && <span> FCHK空间网格需在“分析”中计算。</span>}
      </div>
    </>
  );
}
