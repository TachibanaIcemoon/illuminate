import { useState } from "react";
import { chargeBasis, exclusionRule, factor, reagent, type ChemicalSpace, type Factor, type Reagent } from "../../shared/reaction/schema";
import { csvBytes, importReagents, optionalNumber, reagentColumns } from "./files";
import { Card, DataTable, Field, csvList, formAction, num, readable, str, type PanelProps } from "./ui";

const basisNames = {
  amountMmol: "物质的量（mmol）", massMg: "质量（mg）", equivalents: "相对参照物（eq）",
  stockMl: "储备液（mL）", neatMl: "纯液体（mL）",
};

function factorLevels(kind: string, input: string): (number | string)[] {
  if (kind === "reagent") return csvList(input);
  if (!input.includes(":")) return csvList(input).map((value) => optionalNumber(value)!);
  const [from, to, step, extra] = input.split(":").map(optionalNumber);
  if (from === undefined || to === undefined || step === undefined || extra !== undefined || step <= 0 || from > to)
    throw new Error("数值范围请填写起点:终点:步长。");
  const steps = (to - from) / step;
  const count = Math.floor(steps + 1e-10) + 1;
  if (!Number.isFinite(count) || count > 300) throw new Error("单个变量最多 300 个水平。");
  return Array.from({ length: count }, (_, i) => Number((from + i * step).toPrecision(13)));
}

export function SpacePanel({ project, busy, apply, perform, save }: PanelProps) {
  const [editing, setEditing] = useState<Reagent>();
  const [factorEdit, setFactorEdit] = useState<Factor>();
  const [factorKind, setFactorKind] = useState<Factor["kind"]>("numeric");
  const [filter, setFilter] = useState("");
  const { space } = project;
  const query = filter.trim().toLowerCase();
  const matching = space.reagents.filter((r) => [r.code, r.name, r.category, r.cas].some((item) => item?.toLowerCase().includes(query)));
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(matching.length / 20));
  const activePage = Math.min(page, pageCount - 1);
  const update = (space: ChemicalSpace, confirmRemoval = false) => apply({ type: "space", space, confirmRemoval });

  function upload(file: File) {
    perform(async () => {
      const imported = await importReagents(file, file.name);
      const reagentByCode = new Map(space.reagents.map((item) => [item.code, item]));
      const overlap = imported.filter((item) => reagentByCode.has(item.code)).length;
      if (overlap && !window.confirm("覆盖 " + overlap + " 条同编号试剂并导入其余试剂？")) return;
      for (const item of imported) reagentByCode.set(item.code, item);
      await update({ ...space, reagents: [...reagentByCode.values()] });
    });
  }

  return (
    <>
      <Card title="试剂目录" hint="试剂编号用于实验条件和投料。不可用试剂会在筛选中排除。"
        actions={<>
          <label className="button secondary-button rx-file-button">导入 XLSX / CSV / JSON
            <input type="file" accept=".xlsx,.csv,.json" disabled={busy} aria-label="导入试剂"
              onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) upload(file); }} />
          </label>
          <button type="button" className="button secondary-button" disabled={busy}
            onClick={() => perform(() => save("化学空间-试剂模板", "csv", csvBytes([reagentColumns])))}>下载 CSV 模板</button>
        </>}>
        <div className="rx-between">
          <Field label="搜索试剂"><input value={filter} onChange={(event) => { setFilter(event.target.value); setPage(0); }} placeholder="编号、名称、分类或 CAS" /></Field>
          <span className="rx-hint">{matching.length} 条 · 第 {activePage + 1}/{pageCount} 页</span>
        </div>
        <DataTable headers={["编号", "名称", "分类", "分子式 · CAS", "分子量 g/mol", "库存", "用量", "状态", "操作"]}>
          {matching.slice(activePage * 20, (activePage + 1) * 20).map((r) => <tr key={r.code}>
            <td><strong>{r.code}</strong></td><td>{r.name}</td><td>{r.category}</td>
            <td>{[r.formula, r.cas].filter(Boolean).join(" · ") || "—"}</td><td>{readable(r.molarMass)}</td>
            <td>{r.inventory ? r.inventory.value + " " + r.inventory.unit + (r.inventory.location ? " · " + r.inventory.location : "") : "—"}</td>
            <td>{r.charge ? r.charge.value + " " + basisNames[r.charge.basis] : "—"}</td><td>{r.available ? "可用" : "不可用"}</td>
            <td><button type="button" className="button secondary-button" disabled={busy}
              onClick={() => { setEditing(r); document.getElementById("reagent-form")?.scrollIntoView({ block: "nearest" }); }}>编辑 {r.code}</button></td>
          </tr>)}
        </DataTable>
        {pageCount > 1 && <div className="rx-actions">
          <button type="button" className="button secondary-button" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}>上一页</button>
          <button type="button" className="button secondary-button" disabled={activePage + 1 === pageCount} onClick={() => setPage(activePage + 1)}>下一页</button>
        </div>}
        <hr className="rx-rule" />
        <h4>{editing ? "编辑 " + editing.code : "添加试剂"}</h4>
        <form className="rx-form" key={editing?.code ?? "new"} id="reagent-form" onSubmit={formAction(perform, async (data) => {
          const chargeValue = num(data, "chargeValue");
          const inventoryValue = num(data, "inventoryValue");
          const next = reagent.parse({
            code: str(data, "code"), name: str(data, "name"), category: str(data, "category"),
            formula: str(data, "formula") || undefined, cas: str(data, "cas") || undefined, molarMass: num(data, "molarMass"),
            stockMolL: num(data, "stockMolL"), densityGmL: num(data, "densityGmL"), available: data.has("available"),
            notes: str(data, "notes"),
            inventory: inventoryValue === undefined ? undefined : { value: inventoryValue, unit: str(data, "inventoryUnit"), location: str(data, "location") || undefined },
            charge: chargeValue === undefined ? undefined : { value: chargeValue, basis: str(data, "basis") },
          });
          if (!editing && space.reagents.some((r) => r.code === next.code)) throw new Error("试剂编号已存在，请在目录中编辑。");
          await update({ ...space, reagents: editing ? space.reagents.map((r) => r.code === editing.code ? next : r) : [...space.reagents, next] });
          setEditing(undefined);
          (document.getElementById("reagent-form") as HTMLFormElement | null)?.reset();
        })}>
          <fieldset className="rx-fields" disabled={busy}>
            <Field label="试剂编号"><input name="code" required readOnly={!!editing} defaultValue={editing?.code} placeholder="如 SOLV-01" /></Field>
            <Field label="试剂名称"><input name="name" required defaultValue={editing?.name} /></Field>
            <Field label="分类"><input name="category" required defaultValue={editing?.category} /></Field>
            <Field label="分子式"><input name="formula" defaultValue={editing?.formula} /></Field>
            <Field label="CAS"><input name="cas" defaultValue={editing?.cas} /></Field>
            <Field label="分子量（g/mol）"><input type="number" step="any" min={0} name="molarMass" defaultValue={editing?.molarMass} /></Field>
            <Field label="储备液浓度（mol/L）"><input type="number" step="any" min={0} name="stockMolL" defaultValue={editing?.stockMolL} /></Field>
            <Field label="纯品密度（g/mL）"><input type="number" step="any" min={0} name="densityGmL" defaultValue={editing?.densityGmL} /></Field>
            <Field label="库存数量"><input type="number" step="any" min={0} name="inventoryValue" defaultValue={editing?.inventory?.value} /></Field>
            <Field label="库存单位"><select name="inventoryUnit" defaultValue={editing?.inventory?.unit ?? "g"}>
              {["g", "mg", "mL", "mmol"].map((unit) => <option key={unit}>{unit}</option>)}
            </select></Field>
            <Field label="库存位置"><input name="location" defaultValue={editing?.inventory?.location} /></Field>
            <Field label="默认用量"><input type="number" step="any" min={0} name="chargeValue" defaultValue={editing?.charge?.value} /></Field>
            <Field label="用量基准"><select name="basis" defaultValue={editing?.charge?.basis ?? "amountMmol"}>
              {chargeBasis.options.map((basis) => <option key={basis} value={basis}>{basisNames[basis]}</option>)}
            </select></Field>
            <Field label="备注"><input name="notes" defaultValue={editing?.notes} /></Field>
            <label className="rx-checkbox"><input name="available" type="checkbox" defaultChecked={editing?.available ?? true} />允许参与组合</label>
            <div className="rx-wide rx-actions">
              <button className="button primary-button" type="submit">保存试剂</button>
              {editing && <button className="button secondary-button" type="button" onClick={() => setEditing(undefined)}>取消编辑</button>}
              {editing && <button className="button secondary-button" type="button" onClick={() => perform(async () => {
                if (space.factors.some((f) => f.kind === "reagent" && f.levels.includes(editing.code)))
                  throw new Error("此试剂仍被变量引用。请先编辑该变量或将试剂标记为不可用。");
                if (!window.confirm("从当前试剂目录移除 " + editing.code + "？")) return;
                await update({ ...space, reagents: space.reagents.filter((r) => r.code !== editing.code) }, true);
                setEditing(undefined);
              })}>移除试剂</button>}
            </div>
          </fieldset>
        </form>
      </Card>
      <Card title="变量与水平" hint="常用数值键为 temperatureC（°C）和 timeMin（min）。数值支持逗号列表或起点:终点:步长。">
        <DataTable headers={["变量", "键", "类型", "水平", "操作"]}>
          {space.factors.map((f) => <tr key={f.key}><td>{f.label}</td><td>{f.key}</td><td>{f.kind}</td>
            <td>{f.levels.slice(0, 20).join(", ")}{f.levels.length > 20 && " · 共 " + f.levels.length}</td>
            <td><button type="button" className="button secondary-button" disabled={busy} onClick={() => { setFactorEdit(f); setFactorKind(f.kind); }}>编辑</button></td>
          </tr>)}
        </DataTable>
        <form className="rx-form" key={factorEdit?.key ?? "new"} onSubmit={formAction(perform, async (data) => {
          const updated = factor.parse({ key: str(data, "key"), label: str(data, "label"), kind: factorKind, levels: factorLevels(factorKind, str(data, "levels")) });
          if (!factorEdit && space.factors.some((f) => f.key === updated.key)) throw new Error("变量键已使用。");
          await update({ ...space, factors: factorEdit ? space.factors.map((f) => f.key === factorEdit.key ? updated : f) : [...space.factors, updated] });
          setFactorEdit(undefined);
        })}>
          <fieldset className="rx-fields" disabled={busy}>
            <Field label="变量键"><input name="key" required readOnly={!!factorEdit} defaultValue={factorEdit?.key} placeholder="temperatureC" /></Field>
            <Field label="显示名称"><input name="label" required defaultValue={factorEdit?.label} placeholder="温度（°C）" /></Field>
            <Field label="变量类型"><select value={factorKind} onChange={(event) => setFactorKind(event.target.value as Factor["kind"])}>
              <option value="numeric">数值</option><option value="reagent">试剂编号</option>
            </select></Field>
            <Field label="离散水平或数值范围"><input name="levels" required defaultValue={factorEdit?.levels.join(", ")}
              placeholder={factorKind === "numeric" ? "25:45:10" : "SOLV-01, SOLV-02"} /></Field>
            <div className="rx-wide rx-actions">
              <button type="submit" className="button primary-button">保存变量</button>
              {factorEdit && <button type="button" className="button secondary-button" onClick={() => setFactorEdit(undefined)}>取消编辑</button>}
              {factorEdit && <button type="button" className="button secondary-button" onClick={() => perform(async () => {
                const linked = space.rules.filter((r) => Object.hasOwn(r.when, factorEdit.key));
                if (!window.confirm("移除变量「" + factorEdit.label + "」" + (linked.length ? "及其 " + linked.length + " 条约束" : "") + "？")) return;
                await update({ ...space, factors: space.factors.filter((f) => f.key !== factorEdit.key), rules: space.rules.filter((r) => !linked.includes(r)) }, true);
                setFactorEdit(undefined);
              })}>移除变量</button>}
            </div>
          </fieldset>
        </form>
      </Card>
      <Card title="排除约束" hint="当一行条件满足该规则的全部键值时，筛选与批次审核都会排除它。">
        <DataTable headers={["约束", "类型", "匹配条件", "操作"]}>
          {space.rules.map((rule, i) => <tr key={rule.label + i}><td>{rule.label}</td>
            <td>{rule.type === "safety" ? "安全" : "可行性"}</td><td>{JSON.stringify(rule.when)}</td>
            <td><button className="button secondary-button" type="button" disabled={busy} onClick={() => perform(async () => {
              if (window.confirm("移除约束「" + rule.label + "」？")) await update({ ...space, rules: space.rules.filter((_, index) => index !== i) }, true);
            })}>移除</button></td>
          </tr>)}
        </DataTable>
        <form className="rx-form" onSubmit={formAction(perform, async (data) => {
          const clauses = str(data, "clauses").split(/[,，]/).map((part) => part.split("=").map((value) => value.trim()));
          const pairs = clauses.map(([key, value, trailing]) => {
            const factor = space.factors.find((f) => f.key === key);
            if (!factor || !value || trailing !== undefined) throw new Error("请使用变量键=水平的格式。");
            return [key, factor.kind === "numeric" ? optionalNumber(value) : value];
          });
          if (new Set(pairs.map(([key]) => key)).size !== pairs.length) throw new Error("规则内变量键重复。");
          const label = str(data, "label");
          if (space.rules.some((rule) => rule.label === label)) throw new Error("约束名称已存在。");
          const rule = exclusionRule.parse({ label, type: str(data, "type"), when: Object.fromEntries(pairs) });
          await update({ ...space, rules: [...space.rules, rule] });
        })}>
          <fieldset className="rx-fields" disabled={busy}>
            <Field label="约束名称"><input name="label" required /></Field>
            <Field label="约束类型"><select name="type"><option value="safety">安全</option><option value="feasibility">可行性</option></select></Field>
            <Field label="匹配条件"><input name="clauses" required placeholder="temperatureC=45,solvent=SOLV-01" /></Field>
            <div className="rx-actions rx-wide"><button className="button primary-button" type="submit">添加规则</button></div>
          </fieldset>
        </form>
      </Card>
    </>
  );
}
