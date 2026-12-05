import { useState } from "react";
import { Field } from "./controls";
import { clone, uid, type ChemicalDrawing } from "./types";
import { arrangeReaction, connected, valence, limit } from "./editing";
import type { DrawingSelection } from "./DrawingCanvas";
import { groupTemplates, insertGroup, insertTemplate, repairOverlaps, ringTemplates } from "./drawingAutomation";
interface Props {
  doc: ChemicalDrawing;
  selection: DrawingSelection;
  edit(action: (d: ChemicalDrawing) => ChemicalDrawing): void;
  setSelection(selection: DrawingSelection): void;
}
export function DrawingInspector({
  doc,
  selection,
  edit,
  setSelection,
}: Props) {
  const selected = doc.atoms.filter((a) => selection.atoms.includes(a.id)),
    a = selected.length === 1 ? selected[0] : undefined,
    b =
      selection.bonds.length === 1
        ? doc.bonds.find((b) => b.id === selection.bonds[0])
        : undefined;
  const [degrees, setDegrees] = useState(30),
    [dx, setDX] = useState(36),
    [dy, setDY] = useState(0),
    [template, setTemplate] = useState("pyridine"),
    [group, setGroup] = useState("hydroxyl");
  const templateLabels: Record<string, string> = { benzene: "苯", naphthalene: "萘", cyclopropane: "环丙烷", cyclobutane: "环丁烷", cyclopentane: "环戊烷", cyclohexane: "环己烷", cyclooctane: "环辛烷", pyridine: "吡啶", pyrimidine: "嘧啶", pyrazine: "吡嗪", piperidine: "哌啶", piperazine: "哌嗪", morpholine: "吗啉", pyrrole: "吡咯", furan: "呋喃", thiophene: "噻吩", thiazole: "噻唑", oxazole: "噁唑", imidazole: "咪唑", pyrazole: "吡唑" };
  const groupLabels = { methyl: "甲基", hydroxyl: "羟基", amino: "氨基", carboxyl: "羧基", nitro: "硝基", aldehyde: "醛基" };
  const transform = (angle: number, flipX = false, flipY = false) =>
    edit((d) => {
      const ids = new Set([
          ...selection.atoms,
          ...d.bonds
            .filter((b) => selection.bonds.includes(b.id))
            .flatMap((b) => [b.begin, b.end]),
        ]),
        points = d.atoms.filter((a) => ids.has(a.id));
      if (!points.length) return d;
      const cx = points.reduce((s, a) => s + a.x, 0) / points.length,
        cy = points.reduce((s, a) => s + a.y, 0) / points.length,
        theta = (angle * Math.PI) / 180;
      const move = (x: number, y: number) => {
        const u = (x - cx) * (flipX ? -1 : 1),
          v = (y - cy) * (flipY ? -1 : 1);
        return {
          x: cx + u * Math.cos(theta) - v * Math.sin(theta),
          y: cy + u * Math.sin(theta) + v * Math.cos(theta),
        };
      };
      points.forEach((a) => Object.assign(a, move(a.x, a.y)));
      d.annotations.forEach((a) => {
        if (selection.annotations.includes(a.id)) {
          const p = move(a.x, a.y),
            q = move(a.endX, a.endY);
          a.x = p.x;
          a.y = p.y;
          a.endX = q.x;
          a.endY = q.y;
        }
      });
      return d;
    });
  const role = (name: "reactantAtomIDs" | "productAtomIDs" | "agentAtomIDs") =>
    edit((d) => {
      const r = d.reaction ?? {
        id: uid(),
        reactantAtomIDs: [],
        productAtomIDs: [],
        agentAtomIDs: [],
        conditions: "",
        arrowID: d.annotations.find((a) => a.kind === "arrow")?.id,
      };
      for (const key of [
        "reactantAtomIDs",
        "productAtomIDs",
        "agentAtomIDs",
      ] as const)
        r[key] = r[key].filter((id) => !selection.atoms.includes(id));
      r[name].push(...selection.atoms);
      d.reaction = r;
      return d;
    });
  return (
    <>
      <h3>结构属性</h3>
      <p className="structure-hint">
        {doc.atoms.length}原子 · {doc.bonds.length}键 · 已选
        {selection.atoms.length}原子、{selection.bonds.length}键
      </p>
      <details>
        <summary>结构模板与整理</summary>
        <Field title="环与杂环">
          <select aria-label="命名环模板" value={template} onChange={e => setTemplate(e.target.value)}>
            {Object.keys(ringTemplates).map(name => <option value={name} key={name}>{templateLabels[name]}</option>)}
          </select>
        </Field>
        <button onClick={() => edit(d => insertTemplate(d, template, d.atoms.length ? Math.max(...d.atoms.map(a => a.x)) + 100 : 0, 0))}>插入模板</button>
        <Field title="官能团">
          <select aria-label="官能团模板" value={group} onChange={e => setGroup(e.target.value)}>
            {groupTemplates.map(name => <option value={name} key={name}>{groupLabels[name]}</option>)}
          </select>
        </Field>
        <button onClick={() => edit(d => insertGroup(d, group, selection.atoms.length === 1 ? selection.atoms[0] : undefined, d.atoms.length ? Math.max(...d.atoms.map(a => a.x)) + 80 : 0, 0))}>添加官能团</button>
        <p className="structure-hint">选择一个原子可在该处接入官能团。</p>
        <button onClick={() => edit(repairOverlaps)}>合并重叠原子与键</button>
      </details>
      {a && (
        <>
          <Field title="元素">
            <input
              key={`${a.id}-${a.element}`}
              defaultValue={a.element}
              onBlur={(e) => {
                const value = e.target.value.trim();
                if (value && value !== a.element)
                  edit((d) => {
                    const atom = d.atoms.find((x) => x.id === a.id)!;
                    atom.element = value;
                    return d;
                  });
              }}
            />
          </Field>
          <div className="structure-triple">
            {[
              ["charge", "电荷"],
              ["isotope", "同位素"],
              ["mapNumber", "映射号"],
            ].map(([key, label]) => (
              <Field
                key={`${a.id}-${key}-${a[key as "charge" | "isotope" | "mapNumber"]}`}
                title={label}
              >
                <input
                  type="number"
                  defaultValue={
                    a[key as "charge" | "isotope" | "mapNumber"] ?? ""
                  }
                  onBlur={(e) => {
                    const value =
                      e.target.value === ""
                        ? undefined
                        : Number(e.target.value);
                    edit((d) => {
                      const target = d.atoms.find((x) => x.id === a.id)!;
                      if (key === "charge") target.charge = value ?? 0;
                      else if (key === "isotope") target.isotope = value;
                      else target.mapNumber = value;
                      return d;
                    });
                  }}
                />
              </Field>
            ))}
          </div>
          <Field title="自由基">
            <select
              value={a.radical ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                edit((d) => {
                  d.atoms.find((x) => x.id === a.id)!.radical = v || undefined;
                  return d;
                });
              }}
            >
              <option value="">无</option>
              <option value="singlet">单重态</option>
              <option value="doublet">双重态</option>
              <option value="triplet">三重态</option>
            </select>
          </Field>
          <p className="structure-hint">
            当前键价：{valence(doc, a.id)}
            {limit(a) !== undefined
              ? ` / ${limit(a)}`
              : "（金属不作有机键价推断）"}
          </p>
        </>
      )}
      {b && (
        <>
          <Field title="键级">
            <select
              value={b.order}
              onChange={(e) => {
                const order = Number(e.target.value);
                edit((d) => {
                  const bond = d.bonds.find((x) => x.id === b.id)!;
                  bond.order = order;
                  if (order !== 1) bond.stereo = "plain";
                  return d;
                });
              }}
            >
              <option value={1}>单键</option>
              <option value={2}>双键</option>
              <option value={3}>三键</option>
              <option value={4}>芳香键</option>
            </select>
          </Field>
          <Field title="立体键">
            <select
              value={b.stereo}
              onChange={(e) => {
                const stereo = e.target.value as typeof b.stereo;
                edit((d) => {
                  const bond = d.bonds.find((x) => x.id === b.id)!;
                  bond.stereo = stereo;
                  if (stereo !== "plain") bond.order = 1;
                  return d;
                });
              }}
            >
              <option value="plain">普通</option>
              <option value="wedge">实楔</option>
              <option value="hash">虚楔</option>
              <option value="wavy">波浪</option>
            </select>
          </Field>
          <button
            onClick={() =>
              edit((d) => {
                const bond = d.bonds.find((x) => x.id === b.id)!;
                [bond.begin, bond.end] = [bond.end, bond.begin];
                return d;
              })
            }
          >
            反转键方向
          </button>
        </>
      )}
      {selection.annotations.length === 1 &&
        (() => {
          const a = doc.annotations.find(
            (a) => a.id === selection.annotations[0],
          );
          if (!a) return null;
          return a.kind === "text" ? (
            <Field title="文本内容">
              <textarea
                key={`${a.id}-${a.text}`}
                defaultValue={a.text}
                onBlur={(e) => {
                  const text = e.target.value;
                  edit((d) => {
                    d.annotations.find((x) => x.id === a.id)!.text = text;
                    return d;
                  });
                }}
              />
            </Field>
          ) : null;
        })()}
      <details open={selected.length > 1}>
        <summary>选择与变换</summary>
        <div className="structure-inline">
          <button
            onClick={() =>
              setSelection({
                atoms: doc.atoms.map((a) => a.id),
                bonds: [],
                annotations: doc.annotations.map((a) => a.id),
              })
            }
          >
            全选
          </button>
          <button
            disabled={!selection.atoms.length}
            onClick={() =>
              setSelection({
                atoms: [...connected(doc, selection.atoms[0])],
                bonds: [],
                annotations: [],
              })
            }
          >
            选择分子
          </button>
        </div>
        <Field title="旋转角 / °">
          <input
            type="number"
            value={degrees}
            onChange={(e) => setDegrees(e.target.valueAsNumber)}
          />
        </Field>
        <div className="structure-inline">
          <button
            disabled={!selection.atoms.length && !selection.bonds.length}
            onClick={() => transform(degrees)}
          >
            旋转
          </button>
          <button onClick={() => transform(0, true)}>左右翻转</button>
          <button onClick={() => transform(0, false, true)}>上下翻转</button>
        </div>
        <Field title="平移x / y（绘图点）">
          <div className="structure-triple">
            <input
              type="number"
              value={dx}
              onChange={(e) => setDX(e.target.valueAsNumber)}
            />
            <input
              type="number"
              value={dy}
              onChange={(e) => setDY(e.target.valueAsNumber)}
            />
          </div>
        </Field>
        <button
          onClick={() =>
            edit((d) => {
              d.atoms.forEach((a) => {
                if (selection.atoms.includes(a.id)) {
                  a.x += dx;
                  a.y += dy;
                }
              });
              return d;
            })
          }
        >
          平移所选
        </button>
        <div className="structure-inline">
          <button
            disabled={!selected.length}
            onClick={() =>
              edit((d) => {
                const group = uid();
                d.atoms.forEach((a) => {
                  if (selection.atoms.includes(a.id)) a.groupID = group;
                });
                d.annotations.forEach((a) => {
                  if (selection.annotations.includes(a.id)) a.groupID = group;
                });
                return d;
              })
            }
          >
            编组
          </button>
          <button
            disabled={!selected.length}
            onClick={() =>
              edit((d) => {
                const groups = new Set(
                  selected.map((a) => a.groupID).filter(Boolean),
                );
                d.atoms.forEach((a) => {
                  if (selection.atoms.includes(a.id) || groups.has(a.groupID))
                    delete a.groupID;
                });
                d.annotations.forEach((a) => {
                  if (groups.has(a.groupID)) delete a.groupID;
                });
                return d;
              })
            }
          >
            解组
          </button>
        </div>
      </details>
      <details>
        <summary>反应角色</summary>
        <p className="structure-hint">
          先选择完整的反应物、产物或试剂，再标记角色。
        </p>
        <div className="structure-inline">
          <button
            disabled={!selected.length}
            onClick={() => role("reactantAtomIDs")}
          >
            反应物
          </button>
          <button
            disabled={!selected.length}
            onClick={() => role("productAtomIDs")}
          >
            产物
          </button>
          <button
            disabled={!selected.length}
            onClick={() => role("agentAtomIDs")}
          >
            试剂
          </button>
        </div>
        {doc.reaction && (
          <>
            <p className="structure-hint">
              反应物{doc.reaction.reactantAtomIDs.length}原子 · 产物
              {doc.reaction.productAtomIDs.length}原子 · 试剂
              {doc.reaction.agentAtomIDs.length}原子
            </p>
            <Field title="反应条件">
              <textarea
                key={`${doc.id}-${doc.reaction.conditions}-conditions`}
                defaultValue={doc.reaction.conditions}
                onBlur={(e) => {
                  const text = e.target.value;
                  edit((d) => {
                    d.reaction!.conditions = text;
                    return d;
                  });
                }}
              />
            </Field>
            <div className="structure-inline">
              <button onClick={() => edit(arrangeReaction)}>
                整理反应布局
              </button>
              <button
                onClick={() =>
                  edit((d) => {
                    delete d.reaction;
                    return d;
                  })
                }
              >
                清除反应角色
              </button>
            </div>
          </>
        )}
      </details>
      <details>
        <summary>键盘操作</summary>
        <p className="structure-hint">
          方向键切换原子/键；空格选整分子。原子：1延链、2羰基、3/a苯环、6六元环、7五元环、4实楔、5虚楔。键：1/2/3键级、5/6并环、a芳香并环。c/n/o/s/p等改元素，+/-改电荷。Ctrl+C/V复制粘贴，Ctrl+Z撤销。
        </p>
      </details>
    </>
  );
}
