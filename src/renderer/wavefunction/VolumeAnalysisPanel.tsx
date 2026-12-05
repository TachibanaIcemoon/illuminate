import { useState } from "react";
import {
  densityKind,
  pointCount,
  unitTitles,
  voxelVolume,
  type ElectronicVolume,
  type PlaneSample,
  type WavefunctionEngineStatus,
} from "../../shared/wavefunction";
import type { WavefunctionDocument } from "./documents";
export interface VolumeStatistics {
  integral: number;
  squaredIntegral?: number;
  min: number;
  max: number;
  planes: PlaneSample[];
}
interface Props {
  volume: ElectronicVolume;
  field: number;
  stats?: VolumeStatistics;
  documents: WavefunctionDocument[];
  currentID: string;
  busy: boolean;
  engine?: WavefunctionEngineStatus;
  onCombine: (
    operation: "add" | "difference",
    references: Record<string, number>,
    validateFragments: boolean,
  ) => void;
  onBader: (referenceID: string, zval: string) => void;
  onConfigure: () => void;
}
export function VolumeAnalysisPanel({
  volume,
  field,
  stats,
  documents,
  currentID,
  busy,
  engine,
  onCombine,
  onBader,
  onConfigure,
}: Props) {
  const [referenceFields, setReferenceFields] = useState<
      Record<string, number>
    >({}),
    [fragmentCheck, setFragmentCheck] = useState(false),
    [baderReference, setBaderReference] = useState(""),
    [zval, setZval] = useState("");
  const selectedField = volume.fields[field];
  const combine = (operation: "add" | "difference") =>
    onCombine(operation, referenceFields, fragmentCheck);
  const runBader = () => onBader(baderReference, zval);
  return (
    <>
      <section className="wf-panel">
        <h3>网格积分</h3>
        <dl className="wf-metadata">
          <dt>标量与单位</dt>
          <dd>
            {selectedField.title} · {unitTitles[selectedField.unit]}
          </dd>
          <dt>边界 / 点数</dt>
          <dd>
            {volume.periodic ? "周期体素积分" : "有限盒复合梯形积分"} /{" "}
            {pointCount(volume).toLocaleString()}
          </dd>
          <dt>体素体积</dt>
          <dd>{voxelVolume(volume).toPrecision(10)} Å³</dd>
          <dt>值域</dt>
          <dd>
            {stats
              ? `${stats.min.toPrecision(8)} → ${stats.max.toPrecision(8)}`
              : "计算中"}
          </dd>
          <dt>
            {densityKind(selectedField.kind)
              ? selectedField.kind === "spinDensity"
                ? "自旋差积分"
                : "电子数积分"
              : "标量体积分"}
          </dt>
          <dd>
            {stats?.integral.toPrecision(12) ?? "计算中"}{" "}
            {selectedField.unit === "electronsPerAngstrom3"
              ? "e"
              : unitTitles[selectedField.unit] + "·Å³"}
          </dd>
          {stats?.squaredIntegral !== undefined && (
            <>
              <dt>∫|ψ|²dV</dt>
              <dd>{stats.squaredIntegral.toPrecision(12)}</dd>
            </>
          )}
        </dl>
        <p className="wf-hint">
          密度积分是电子数或电子数差；净电荷还需明确核电荷或实际赝势ZVAL。未知标量积分不作电子数解释。
        </p>
      </section>
      <section className="wf-panel">
        <h3>密度差分 / 相加</h3>
        <p className="wf-hint">
          严格要求一致原点、步长、网格、边界、物理量和自旋通道；不自动对齐或重采样。
        </p>
        {documents
          .filter((d) => d.id !== currentID && d.parsed.type === "volume")
          .map((d) => {
            const v = (
              d.parsed as {
                type: "volume";
                volume: ElectronicVolume;
              }
            ).volume;
            return (
              <div key={d.id} className="wf-reference">
                <label>
                  <input
                    type="checkbox"
                    checked={d.id in referenceFields}
                    onChange={(e) =>
                      setReferenceFields((prev) => {
                        const next = { ...prev };
                        if (e.target.checked) next[d.id] = 0;
                        else delete next[d.id];
                        return next;
                      })
                    }
                  />
                  {d.title}
                </label>
                {d.id in referenceFields && (
                  <select
                    aria-label={d.title + "参考场"}
                    value={referenceFields[d.id]}
                    onChange={(e) =>
                      setReferenceFields((prev) => ({
                        ...prev,
                        [d.id]: Number(e.target.value),
                      }))
                    }
                  >
                    {v.fields.map((f, i) => (
                      <option key={f.id} value={i}>
                        {f.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            );
          })}
        <label className="wf-row">
          <input
            type="checkbox"
            checked={fragmentCheck}
            onChange={(e) => setFragmentCheck(e.target.checked)}
          />
          差分时核验片段原子无重复并完整覆盖原体系
        </label>
        <div className="wf-row">
          <button
            className="button"
            disabled={!!busy || !Object.keys(referenceFields).length}
            onClick={() => combine("difference")}
          >
            当前密度 − 所选参考
          </button>
          <button
            className="button"
            disabled={!!busy || !Object.keys(referenceFields).length}
            onClick={() => combine("add")}
          >
            相加（如AECCAR0+AECCAR2）
          </button>
        </div>
      </section>
      <section className="wf-panel">
        <h3>Bader原子盆</h3>
        <p className="wf-hint">
          {engine?.bader.available
            ? "Windows Bader 引擎已就绪"
            : (engine?.bader.reason ?? "正在检查引擎")}
          。全电子参考确定盆边界；积分对象为所选总电子密度。
        </p>
        <label className="wf-stack">
          全电子参考
          <select
            value={baderReference}
            onChange={(e) => setBaderReference(e.target.value)}
          >
            <option value="">选择参考密度（首个场）</option>
            {documents
              .filter((d) => d.id !== currentID && d.parsed.type === "volume")
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
          </select>
        </label>
        <label className="wf-stack">
          实际赝势ZVAL（可选，逐原子）
          <input
            value={zval}
            onChange={(e) => setZval(e.target.value)}
            placeholder="未提供时仅输出盆内电子数"
          />
        </label>
        <div className="wf-row">
          <button
            className="button"
            disabled={!!busy || !engine?.bader.available}
            onClick={runBader}
          >
            运行Bader
          </button>
          <button className="button" onClick={onConfigure}>
            更换 Bader 引擎…
          </button>
        </div>
      </section>
    </>
  );
}
