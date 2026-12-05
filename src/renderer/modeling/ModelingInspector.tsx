import { useEffect, useState } from "react";
import { uid } from "../chemistry/types";
import { Field, NumberInput, TripleInput } from "../chemistry/controls";
import {
  add,
  adjustMeasurement,
  cartesian,
  checkOverlaps,
  constrainedPosition,
  fractional,
  measurement,
  modelAtom,
  norm,
  rotatePoint,
  sub,
  volume,
  type AtomicStructure,
  type Cell,
  type Vec3,
} from "./types";
interface Props {
  doc: AtomicStructure;
  selected: string[];
  setSelected(ids: string[]): void;
  edit(action: (doc: AtomicStructure) => AtomicStructure): void;
  onError(message: string): void;
}
export function ModelingInspector({
  doc,
  selected,
  setSelected,
  edit,
  onError,
}: Props) {
  const [element, setElement] = useState("C"),
    [position, setPosition] = useState<Vec3>([0, 0, 0]),
    [fractionalMode, setFractionalMode] = useState(false),
    [charge, setCharge] = useState(0),
    [tag, setTag] = useState(0);
  const [cell, setCell] = useState<Cell>(doc.cell),
    [pbc, setPBC] = useState(doc.pbc),
    [scaleAtoms, setScaleAtoms] = useState(false),
    [translation, setTranslation] = useState<Vec3>([0, 0, 0]),
    [axis, setAxis] = useState<Vec3>([0, 0, 1]),
    [angle, setAngle] = useState(30),
    [target, setTarget] = useState(1.5),
    [bondOrder, setBondOrder] = useState(1),
    [image, setImage] = useState<Vec3>([0, 0, 0]);
  const chosen = selected
      .map((id) => doc.atoms.find((a) => a.id === id))
      .filter((a) => !!a),
    single = chosen.length === 1 ? chosen[0] : undefined;
  useEffect(() => {
    setCell(doc.cell);
    setPBC(doc.pbc);
  }, [doc.cell, doc.pbc]);
  useEffect(() => {
    if (single) {
      setElement(single.element);
      setCharge(single.charge);
      setTag(single.tag);
      try {
        setPosition(
          fractionalMode
            ? fractional(single.position, doc.cell)
            : single.position,
        );
      } catch (e) {
        onError(String(e));
        setFractionalMode(false);
      }
    }
  }, [
    single?.id,
    single?.position,
    single?.element,
    single?.charge,
    single?.tag,
    fractionalMode,
    doc.cell,
  ]);
  let measured = "";
  try {
    if (selected.length >= 2 && selected.length <= 4)
      measured = `${measurement(doc, selected).toFixed(4)} ${selected.length === 2 ? "Å" : "°"}`;
  } catch (e) {
    measured = String(e);
  }
  const attempt = (action: () => void) => {
    try {
      action();
    } catch (e) {
      onError(String(e));
    }
  };
  return (
    <>
      <h3>原子与坐标</h3>
      <p className="structure-hint">
        已选{selected.length}
        个原子。Shift逐个加选；顺序用于测量。位置和晶胞均为Å。
      </p>
      {selected.length > 0 && (
        <div className="structure-inline">
          <button onClick={() => setSelected([])}>清除选择</button>
          <button
            onClick={() =>
              edit((d) => {
                const set = new Set(selected);
                d.atoms = d.atoms.filter((a) => !set.has(a.id));
                d.bonds = d.bonds.filter(
                  (b) => !set.has(b.begin) && !set.has(b.end),
                );
                return d;
              })
            }
          >
            删除所选
          </button>
        </div>
      )}
      <Field title={single ? "原子元素" : "新增原子元素"}>
        <input value={element} onChange={(e) => setElement(e.target.value)} />
      </Field>
      <label className="structure-inline">
        <input
          type="checkbox"
          checked={fractionalMode}
          onChange={(e) => setFractionalMode(e.target.checked)}
        />
        分数坐标
      </label>
      <Field title={fractionalMode ? "分数x y z" : "x y z / Å"}>
        <TripleInput value={position} onChange={setPosition} />
      </Field>
      <div className="structure-triple">
        <Field title="电荷">
          <NumberInput value={charge} onChange={setCharge} />
        </Field>
        <Field title="标签">
          <NumberInput value={tag} onChange={setTag} step={1} />
        </Field>
      </div>
      <div className="structure-inline">
        <button
          onClick={() =>
            edit((d) => {
              const p = fractionalMode ? cartesian(position, d.cell) : position,
                a = modelAtom(element, p);
              a.charge = charge;
              a.tag = tag;
              d.atoms.push(a);
              checkOverlaps(d, new Set([a.id]));
              return d;
            })
          }
        >
          添加原子
        </button>
        <button
          disabled={!single}
          onClick={() =>
            edit((d) => {
              const a = d.atoms.find((a) => a.id === single!.id)!;
              a.element = element;
              a.position = constrainedPosition(
                fractionalMode ? cartesian(position, d.cell) : position,
                a,
                d,
              );
              a.charge = charge;
              a.tag = tag;
              checkOverlaps(d, new Set([a.id]));
              return d;
            })
          }
        >
          应用到原子
        </button>
      </div>
      <details>
        <summary>固定坐标约束</summary>
        <Field title="约束参考基">
          <select
            value={single?.constraintBasis ?? "cartesian"}
            disabled={!chosen.length}
            onChange={(e) => {
              const basis = e.target.value as "cartesian" | "fractional";
              edit((d) => {
                d.atoms.forEach((a) => {
                  if (selected.includes(a.id)) a.constraintBasis = basis;
                });
                return d;
              });
            }}
          >
            <option value="cartesian">笛卡尔x y z</option>
            <option value="fractional">分数a b c</option>
          </select>
        </Field>
        <div className="structure-inline">
          {[0, 1, 2].map((i) => (
            <label key={i}>
              <input
                type="checkbox"
                disabled={!chosen.length}
                checked={chosen.length > 0 && chosen.every((a) => a.fixed[i])}
                onChange={(e) => {
                  const value = e.target.checked;
                  edit((d) => {
                    d.atoms.forEach((a) => {
                      if (selected.includes(a.id)) a.fixed[i] = value;
                    });
                    return d;
                  });
                }}
              />
              固定
              {single?.constraintBasis === "fractional"
                ? ["a", "b", "c"][i]
                : ["x", "y", "z"][i]}
            </label>
          ))}
        </div>
      </details>
      <details>
        <summary>平移与旋转</summary>
        <Field title="平移向量 / Å">
          <TripleInput value={translation} onChange={setTranslation} />
        </Field>
        <button
          disabled={!selected.length}
          onClick={() =>
            edit((d) => {
              d.atoms.forEach((a) => {
                if (selected.includes(a.id))
                  a.position = constrainedPosition(
                    add(a.position, translation),
                    a,
                    d,
                  );
              });
              checkOverlaps(d, new Set(selected));
              return d;
            })
          }
        >
          平移所选
        </button>
        <Field title="旋转轴x y z">
          <TripleInput value={axis} onChange={setAxis} />
        </Field>
        <Field title="旋转角 / °">
          <NumberInput value={angle} onChange={setAngle} step={5} />
        </Field>
        <button
          disabled={!chosen.length}
          onClick={() =>
            edit((d) => {
              const center = chosen
                .reduce((sum, a) => add(sum, a.position), [0, 0, 0] as Vec3)
                .map((v) => v / chosen.length) as Vec3;
              d.atoms.forEach((a) => {
                if (selected.includes(a.id)) {
                  const p = rotatePoint(a.position, center, axis, angle);
                  if (norm(sub(constrainedPosition(p, a, d), p)) > 1e-8)
                    throw Error("旋转受到固定坐标约束，请先解除约束。");
                  a.position = p;
                }
              });
              checkOverlaps(d, new Set(selected));
              return d;
            })
          }
        >
          绕所选几何中心旋转
        </button>
      </details>
      <details open={!!measured}>
        <summary>测量与键</summary>
        {measured && (
          <p>
            {["", "", "距离", "键角", "二面角"][selected.length]}：{measured}
          </p>
        )}
        <p className="structure-hint">
          周期体系使用严格最小镜像；渲染复制像不参与真实原子选择。
        </p>
        <Field title="目标距离Å / 角度°">
          <NumberInput value={target} onChange={setTarget} />
        </Field>
        <button
          disabled={selected.length < 2 || selected.length > 4}
          onClick={() =>
            attempt(() => edit((d) => adjustMeasurement(d, selected, target)))
          }
        >
          调整一侧片段
        </button>
        <Field title="键级">
          <select
            value={bondOrder}
            onChange={(e) => setBondOrder(Number(e.target.value))}
          >
            <option value={1}>单键</option>
            <option value={2}>双键</option>
            <option value={3}>三键</option>
            <option value={4}>芳香键</option>
          </select>
        </Field>
        <Field title="键末端晶格平移">
          <TripleInput value={image} onChange={setImage} integer />
        </Field>
        <div className="structure-inline">
          <button
            disabled={selected.length !== 2}
            onClick={() =>
              edit((d) => {
                const old = d.bonds.find(
                  (b) =>
                    (b.begin === selected[0] &&
                      b.end === selected[1] &&
                      b.image.every((v, i) => v === image[i])) ||
                    (b.end === selected[0] &&
                      b.begin === selected[1] &&
                      b.image.every((v, i) => -v === image[i])),
                );
                if (old) old.order = bondOrder;
                else
                  d.bonds.push({
                    id: uid(),
                    begin: selected[0],
                    end: selected[1],
                    order: bondOrder,
                    image,
                  });
                return d;
              })
            }
          >
            连接所选原子
          </button>
          <button
            disabled={selected.length !== 2}
            onClick={() =>
              edit((d) => {
                d.bonds = d.bonds.filter(
                  (b) =>
                    !(selected.includes(b.begin) && selected.includes(b.end)),
                );
                return d;
              })
            }
          >
            删除两原子间键
          </button>
        </div>
      </details>
      <details>
        <summary>晶胞与周期边界</summary>
        {cell.map((row, i) => (
          <Field key={i} title={`晶格向量${["a", "b", "c"][i]} / Å`}>
            <TripleInput
              value={row}
              onChange={(v) =>
                setCell(cell.map((r, j) => (j === i ? v : r)) as Cell)
              }
            />
          </Field>
        ))}
        <div className="structure-inline">
          {pbc.map((v, i) => (
            <label key={i}>
              <input
                type="checkbox"
                checked={v}
                onChange={(e) =>
                  setPBC(
                    pbc.map((p, j) =>
                      j === i ? e.target.checked : p,
                    ) as typeof pbc,
                  )
                }
              />
              {["a", "b", "c"][i]}周期
            </label>
          ))}
        </div>
        <label className="structure-inline">
          <input
            type="checkbox"
            checked={scaleAtoms}
            onChange={(e) => setScaleAtoms(e.target.checked)}
          />
          保持分数坐标缩放原子
        </label>
        <button
          onClick={() =>
            edit((d) => {
              if (scaleAtoms)
                d.atoms.forEach((a) => {
                  a.position = cartesian(fractional(a.position, d.cell), cell);
                });
              d.cell = cell;
              d.pbc = pbc;
              checkOverlaps(d);
              return d;
            })
          }
        >
          应用晶胞
        </button>
        <p className="structure-hint">
          晶胞体积：{Math.abs(volume(doc.cell)).toFixed(4)} Å³
        </p>
      </details>
      <details>
        <summary>原子列表（{doc.atoms.length}）</summary>
        <div className="structure-list">
          {doc.atoms.map((a, i) => (
            <button
              key={a.id}
              className={selected.includes(a.id) ? "active" : ""}
              onClick={(e) =>
                setSelected(
                  e.shiftKey
                    ? selected.includes(a.id)
                      ? selected.filter((id) => id !== a.id)
                      : [...selected, a.id]
                    : [a.id],
                )
              }
            >
              {i + 1} {a.element}　
              {a.position.map((v) => v.toFixed(3)).join(" ")}
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
