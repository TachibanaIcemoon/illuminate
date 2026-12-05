import { useState } from "react";
import {
  HARTREE,
  type GaussianCheckpoint,
  type WavefunctionEngineStatus,
  type WavefunctionOperation,
} from "../../shared/wavefunction";
import { downloadText } from "../utils/download";
export interface GaussianControls {
  operation: WavefunctionOperation;
  quality: 1 | 2 | 3;
  orbital: number;
  beta: boolean;
  fragments: number[][];
}
export function GaussianPanel({
  checkpoint,
  engine,
  busy,
  onRun,
  onConfigure,
}: {
  checkpoint: GaussianCheckpoint;
  engine?: WavefunctionEngineStatus;
  busy: boolean;
  onRun: (r: GaussianControls) => void;
  onConfigure: () => void;
}) {
  const [operation, setOperation] = useState<WavefunctionOperation>("orbital"),
    [quality, setQuality] = useState<1 | 2 | 3>(1),
    [orbital, setOrbital] = useState(Math.max(1, checkpoint.alphaElectrons)),
    [beta, setBeta] = useState(false),
    [fragments, setFragments] = useState(""),
    [showAll, setShowAll] = useState(false),
    [error, setError] = useState("");
  const energies = beta ? checkpoint.betaEnergies : checkpoint.alphaEnergies;
  const operations: [WavefunctionOperation, string][] = [
    ["orbital", "分子轨道"],
    ["density", "电子密度"],
    ["spinDensity", "自旋密度"],
    ["potential", "静电势"],
    ["elf", "ELF"],
    ["lol", "LOL"],
    ["rdg", "RDG"],
    ["interactionDensity", "sign(λ₂)ρ"],
    ["mulliken", "Mulliken电荷"],
    ["lowdin", "Löwdin电荷"],
    ["hirshfeld", "Hirshfeld电荷"],
    ["cm5", "CM5电荷"],
    ["mayer", "Mayer键级"],
    ["wiberg", "Wiberg（Löwdin基）"],
    ["qtaim", "QTAIM拓扑与键路径"],
    ["espSurface", "密度表面静电势"],
    ["nci", "NCI弱相互作用"],
    ["igmh", "IGMH片段相互作用"],
  ];
  const run = () => {
    setError("");
    let groups: number[][] = [];
    if (operation === "igmh") {
      groups = fragments
        .split(/[;\n]/)
        .filter((s) => s.trim())
        .map((s) =>
          s
            .split(/[,\s]+/)
            .filter(Boolean)
            .map(Number),
        );
      if (groups.some((g) => g.some((n) => !Number.isInteger(n)))) {
        setError("片段请填写整数原子编号。");
        return;
      }
    }
    onRun({ operation, quality, orbital, beta, fragments: groups });
  };
  return (
    <section className="wf-panel">
      <h3>FCHK波函数</h3>
      <dl className="wf-metadata">
        <dt>方法 / 基组</dt>
        <dd>
          {checkpoint.method} / {checkpoint.basis}
        </dd>
        <dt>原子 / 基函数</dt>
        <dd>
          {checkpoint.atoms.length} / {checkpoint.basisFunctions}
        </dd>
        <dt>体系净电荷 / 多重度</dt>
        <dd>
          {checkpoint.charge} e / {checkpoint.multiplicity}
        </dd>
        <dt>总 / α / β电子</dt>
        <dd>
          {checkpoint.electrons} / {checkpoint.alphaElectrons} /{" "}
          {checkpoint.betaElectrons}
        </dd>
        <dt>总能量</dt>
        <dd>
          {checkpoint.totalEnergy === undefined
            ? "未提供"
            : checkpoint.totalEnergy + " Hartree"}
        </dd>
        <dt>可用矩阵</dt>
        <dd>{checkpoint.densityMatrices.join("；") || "未提供"}</dd>
      </dl>
      <div className="wf-row">
        <strong>计算引擎</strong>
        <span>
          {engine?.multiwfn.available
            ? "Multiwfn " + engine.multiwfn.version
            : (engine?.multiwfn.reason ?? "正在检查")}
        </span>
        <button className="button" onClick={onConfigure}>
          选择Windows引擎
        </button>
      </div>
      <div className="wf-controls">
        <label>
          分析
          <select
            value={operation}
            onChange={(e) =>
              setOperation(e.target.value as WavefunctionOperation)
            }
          >
            {operations.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          网格
          <select
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value) as 1 | 2 | 3)}
          >
            <option value={1}>低</option>
            <option value={2}>中</option>
            <option value={3}>高</option>
          </select>
        </label>
        {operation === "orbital" && (
          <>
            <label>
              自旋
              <select
                value={beta ? "beta" : "alpha"}
                onChange={(e) => {
                  setBeta(e.target.value === "beta");
                  setOrbital(1);
                }}
              >
                <option value="alpha">α / 限制性空间轨道</option>
                {checkpoint.betaEnergies.length > 0 && (
                  <option value="beta">β</option>
                )}
              </select>
            </label>
            <label>
              轨道编号（从1起）
              <input
                type="number"
                min={1}
                max={energies.length}
                value={orbital}
                onChange={(e) => setOrbital(Number(e.target.value))}
              />
            </label>
          </>
        )}
      </div>
      {operation === "igmh" && (
        <label className="wf-stack">
          片段原子编号（逗号分隔，分号或换行分片段）
          <textarea
            rows={3}
            value={fragments}
            onChange={(e) => setFragments(e.target.value)}
            placeholder="1,2,3; 4,5,6"
          />
        </label>
      )}
      <p className="wf-hint">
        固定分析适配单行列式HF/KS；相关或多组态密度不会自动替换为SCF。计算可停止，原始日志及结果会保存在当前资料中。
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        className="button primary"
        disabled={busy || !engine?.multiwfn.available}
        onClick={run}
      >
        {busy ? "计算中…" : "开始计算"}
      </button>
      <details>
        <summary>轨道能级（{energies.length}条）</summary>
        <button
          className="button"
          onClick={() =>
            downloadText(
              "orbital-energies.csv",
              "index,spin,energy_Hartree,energy_eV,occupation\n" +
                energies
                  .map(
                    (e, i) =>
                      `${i + 1},${beta ? "beta" : "alpha"},${e},${e * HARTREE},${checkpoint.betaEnergies.length ? (i < (beta ? checkpoint.betaElectrons : checkpoint.alphaElectrons) ? 1 : 0) : (i < checkpoint.alphaElectrons ? 1 : 0) + (i < checkpoint.betaElectrons ? 1 : 0)}`,
                  )
                  .join("\n"),
              "text/csv;charset=utf-8",
            )
          }
        >
          导出全部能级CSV
        </button>
        <table>
          <thead>
            <tr>
              <th>编号</th>
              <th>能量 / Hartree</th>
              <th>能量 / eV</th>
            </tr>
          </thead>
          <tbody>
            {energies.slice(0, showAll ? energies.length : 200).map((e, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{e.toPrecision(9)}</td>
                <td>{(e * HARTREE).toPrecision(9)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {energies.length > 200 && !showAll && (
          <button className="button" onClick={() => setShowAll(true)}>
            显示全部轨道
          </button>
        )}
      </details>
    </section>
  );
}
