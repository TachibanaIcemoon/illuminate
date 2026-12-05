import { useState } from "react";
import { Field, NumberInput, TripleInput } from "../chemistry/controls";
import { type AtomicStructure, type Vec3 } from "./types";
export type RunBuilder = (
  operation: string,
  parameters?: Record<string, unknown>,
  newDocument?: boolean,
  append?: boolean,
) => Promise<void>;
interface Props {
  current?: AtomicStructure;
  documents: AtomicStructure[];
  busy: boolean;
  run: RunBuilder;
  onError(message: string): void;
}
export function ModelingBuilders({
  current,
  documents,
  busy,
  run,
  onError,
}: Props) {
  const [tab, setTab] = useState("molecule"),
    [smiles, setSmiles] = useState(""),
    [append, setAppend] = useState(false);
  const [forceField, setForceField] = useState("MMFF94"),
    [steps, setSteps] = useState(250);
  const [element, setElement] = useState("Cu"),
    [packing, setPacking] = useState("fcc"),
    [a, setA] = useState(3.615),
    [c, setC] = useState(5.9);
  const [lengths, setLengths] = useState<Vec3>([5.64, 5.64, 5.64]),
    [angles, setAngles] = useState<Vec3>([90, 90, 90]),
    [spacegroup, setSpacegroup] = useState(225);
  const [sites, setSites] = useState("Na 0 0 0\nCl 0.5 0.5 0.5"),
    [matrix, setMatrix] = useState("2 0 0\n0 2 0\n0 0 2"),
    [symprec, setSymprec] = useState(0.001);
  const [miller, setMiller] = useState<Vec3>([1, 1, 1]),
    [layers, setLayers] = useState(4),
    [repeat, setRepeat] = useState<Vec3>([2, 2, 1]),
    [vacuum, setVacuum] = useState(15);
  const [fragmentID, setFragmentID] = useState(""),
    [siteKind, setSiteKind] = useState("top"),
    [siteIndex, setSiteIndex] = useState(1),
    [height, setHeight] = useState(2),
    [anchor, setAnchor] = useState(1),
    [rotation, setRotation] = useState<Vec3>([0, 0, 0]),
    [offset, setOffset] = useState<Vec3>([0, 0, 0]);
  const click = (action: () => void | Promise<void>) => {
    try {
      void Promise.resolve(action()).catch((e) => onError(String(e)));
    } catch (e) {
      onError(String(e));
    }
  };
  const fragments = documents.filter(
    (d) => d.id !== current?.id && !d.pbc.some(Boolean) && d.atoms.length,
  );
  return (
    <>
      <h3>构建结构</h3>
      <div className="structure-segment">
        {[
          ["molecule", "分子"],
          ["crystal", "晶体"],
          ["surface", "表面"],
          ["adsorb", "吸附"],
        ].map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <fieldset
        disabled={busy}
        style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
      >
        {tab === "molecule" && (
          <>
            <Field title="SMILES">
              <input
                placeholder="输入分子SMILES"
                value={smiles}
                onChange={(e) => setSmiles(e.target.value)}
              />
            </Field>
            <Field title="力场">
              <select
                value={forceField}
                onChange={(e) => setForceField(e.target.value)}
              >
                <option>MMFF94</option>
                <option>UFF</option>
              </select>
            </Field>
            <Field title="优化最多步数">
              <NumberInput
                value={steps}
                onChange={setSteps}
                step={50}
                min={1}
                max={2000}
              />
            </Field>
            <label className="structure-inline">
              <input
                type="checkbox"
                checked={append}
                onChange={(e) => setAppend(e.target.checked)}
                disabled={!current}
              />
              追加为独立片段
            </label>
            <button
              disabled={!smiles.trim()}
              onClick={() =>
                click(() =>
                  run(
                    "molecule",
                    { smiles, force_field: forceField, steps },
                    !append || !current,
                    append && !!current,
                  ),
                )
              }
            >
              生成三维构象
            </button>
            <div className="structure-inline">
              <button
                disabled={!current?.atoms.length}
                onClick={() => click(() => run("add_hydrogens"))}
              >
                补氢
              </button>
              <button
                disabled={!current?.atoms.length}
                onClick={() =>
                  click(() =>
                    run("optimize", { force_field: forceField, steps }),
                  )
                }
              >
                力场优化
              </button>
            </div>
            <p className="structure-hint">
              RDKit
              ETKDGv3生成构象，MMFF94/UFF用于非周期分子。能量单位kcal/mol；不代表量化或表面弛豫结果。
            </p>
          </>
        )}
        {tab === "crystal" && (
          <>
            <Field title="体相元素">
              <input
                value={element}
                onChange={(e) => setElement(e.target.value)}
              />
            </Field>
            <Field title="晶型">
              <select
                value={packing}
                onChange={(e) => setPacking(e.target.value)}
              >
                <option value="fcc">FCC 面心立方</option>
                <option value="bcc">BCC 体心立方</option>
                <option value="hcp">HCP 六方密堆积</option>
              </select>
            </Field>
            <Field title="晶格常数a / Å">
              <NumberInput value={a} onChange={setA} min={0.5} />
            </Field>
            {packing === "hcp" && (
              <Field title="c / Å">
                <NumberInput value={c} onChange={setC} />
              </Field>
            )}
            <button
              onClick={() =>
                click(() =>
                  run(
                    "bulk",
                    { element, crystal: packing, a, c, cubic: true },
                    true,
                  ),
                )
              }
            >
              建立体相晶体
            </button>
            <details>
              <summary>空间群与不等价位点</summary>
              <Field title="a b c / Å">
                <TripleInput
                  value={lengths}
                  onChange={setLengths}
                  title="晶格常数"
                />
              </Field>
              <Field title="α β γ / °">
                <TripleInput
                  value={angles}
                  onChange={setAngles}
                  title="晶胞角"
                />
              </Field>
              <Field title="空间群1–230">
                <NumberInput
                  value={spacegroup}
                  onChange={setSpacegroup}
                  step={1}
                  min={1}
                  max={230}
                />
              </Field>
              <Field title="每行：元素 分数x y z">
                <textarea
                  value={sites}
                  onChange={(e) => setSites(e.target.value)}
                />
              </Field>
              <button
                onClick={() =>
                  click(() => {
                    const rows = sites
                      .trim()
                      .split(/\n/)
                      .map((s) => s.trim().split(/\s+/));
                    if (
                      rows.some(
                        (r) =>
                          r.length !== 4 ||
                          r.slice(1).some((v) => !Number.isFinite(Number(v))),
                      )
                    )
                      throw Error("每个位点需要元素和三个分数坐标。");
                    return run(
                      "crystal",
                      {
                        lengths,
                        angles,
                        spacegroup,
                        species: rows.map((r) => r[0]),
                        fractional: rows.map((r) => r.slice(1).map(Number)),
                      },
                      true,
                    );
                  })
                }
              >
                按空间群展开
              </button>
            </details>
            <details open>
              <summary>超胞与对称性</summary>
              <Field title="3×3整数变换矩阵">
                <textarea
                  value={matrix}
                  onChange={(e) => setMatrix(e.target.value)}
                />
              </Field>
              <button
                disabled={!current}
                onClick={() =>
                  click(() => {
                    const rows = matrix
                      .trim()
                      .split(/\n/)
                      .map((s) => s.trim().split(/\s+/).map(Number));
                    if (
                      rows.length !== 3 ||
                      rows.some(
                        (r) =>
                          r.length !== 3 || r.some((v) => !Number.isInteger(v)),
                      )
                    )
                      throw Error("超胞矩阵必须为3×3整数。");
                    return run("supercell", { matrix: rows });
                  })
                }
              >
                生成超胞
              </button>
              <Field title="对称性容差 / Å">
                <NumberInput
                  value={symprec}
                  onChange={setSymprec}
                  step={0.001}
                />
              </Field>
              <button
                disabled={!current}
                onClick={() => click(() => run("symmetry", { symprec }))}
              >
                分析空间群
              </button>
            </details>
          </>
        )}
        {tab === "surface" && (
          <>
            <p className="structure-hint">
              选择三维周期体相后按Miller指数切面；结果a、b周期，c非周期。
            </p>
            <Field title="Miller h k l">
              <TripleInput
                value={miller}
                onChange={setMiller}
                integer
                title="Miller指数"
              />
            </Field>
            <Field title="等价晶格层数">
              <NumberInput
                value={layers}
                onChange={setLayers}
                step={1}
                min={1}
                max={100}
              />
            </Field>
            <Field title="面内重复 x y（第三项固定1）">
              <TripleInput
                value={repeat}
                onChange={(v) => setRepeat([v[0], v[1], 1])}
                integer
                title="超胞重复"
              />
            </Field>
            <Field title="总真空间隙 / Å">
              <NumberInput value={vacuum} onChange={setVacuum} min={1} />
            </Field>
            <button
              disabled={!current}
              onClick={() =>
                click(() =>
                  run("slab", {
                    miller,
                    layers,
                    repeat: repeat.slice(0, 2),
                    vacuum,
                  }),
                )
              }
            >
              生成表面超胞
            </button>
            <p className="structure-hint">
              层数是等价晶格层，不总等于原子平面数。总真空间隙平均分布在表面两侧，请检查表面终止。
            </p>
          </>
        )}
        {tab === "adsorb" && (
          <>
            <Field title="非周期吸附分子">
              <select
                value={fragmentID}
                onChange={(e) => setFragmentID(e.target.value)}
              >
                <option value="">选择已保存的分子</option>
                {fragments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field title="位点">
              <select
                value={siteKind}
                onChange={(e) => setSiteKind(e.target.value)}
              >
                <option value="top">顶位 top</option>
                <option value="bridge">桥位 bridge</option>
                <option value="hollow">空穴位 hollow</option>
              </select>
            </Field>
            <Field title="该类位点序号（从1开始）">
              <NumberInput
                value={siteIndex}
                onChange={setSiteIndex}
                step={1}
                min={1}
              />
            </Field>
            <Field title="吸附高度 / Å">
              <NumberInput
                value={height}
                onChange={setHeight}
                min={0.5}
                max={30}
              />
            </Field>
            <button
              disabled={!current}
              onClick={() => click(() => run("sites", { height }))}
            >
              查找真实吸附位点
            </button>
            <Field title="分子锚定原子序号（从1开始）">
              <NumberInput
                value={anchor}
                onChange={setAnchor}
                step={1}
                min={1}
              />
            </Field>
            <Field title="绕锚点旋转x y z / °">
              <TripleInput
                value={rotation}
                onChange={setRotation}
                title="吸附旋转角"
              />
            </Field>
            <Field title="位点平移 / Å">
              <TripleInput
                value={offset}
                onChange={setOffset}
                title="吸附偏移"
              />
            </Field>
            <button
              disabled={!current || !fragmentID}
              onClick={() =>
                click(() => {
                  const fragment = fragments.find((d) => d.id === fragmentID);
                  if (!fragment) throw Error("吸附分子已不存在。");
                  return run("adsorb", {
                    fragment: { ...fragment, originals: undefined },
                    kind: siteKind,
                    site_index: siteIndex - 1,
                    height,
                    anchor: anchor - 1,
                    rotation,
                    offset,
                  });
                })
              }
            >
              放置吸附分子
            </button>
            <p className="structure-hint">
              ASE/pymatgen真实识别top、bridge、hollow位点。只建立初始几何，保留分子键级；不计算吸附能。
            </p>
          </>
        )}
      </fieldset>
    </>
  );
}
