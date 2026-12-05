import { useState } from "react";
import { executionInput, type ExperimentBatch } from "../../shared/reaction/schema";
import { batchTable, csvBytes, xlsxBytes } from "./files";
import { Card, DataTable, Field, dateLabel, formAction, formatCondition, num, readable, str, type PanelProps } from "./ui";

export const batchStatus: Record<ExperimentBatch["status"], string> = {
  draft: "草稿", approved: "已审核", running: "进行中", completed: "已结束", cancelled: "已取消",
};

export function BatchesPanel(props: PanelProps & { onUplc(): void }) {
  const [id, setId] = useState("");
  const batch = props.project.batches.find((item) => item.id === id) ?? props.project.batches.at(-1);

  return <>
    <Card title="实验批次" hint="审核后可开始人工记录或软件模拟。每个实验的计划投料、实际投料和观察记录单独保存。">
      {batch ? <Field label="当前批次"><select disabled={props.busy} value={batch.id} onChange={(event) => setId(event.target.value)}>
        {props.project.batches.toReversed().map((item) => <option value={item.id} key={item.id}>
          {item.request.name} · {batchStatus[item.status]}
        </option>)}
      </select></Field> : <p className="rx-hint">在实验设计页面添加批次草稿。</p>}
    </Card>
    {batch && <BatchDetail {...props} key={batch.id} batch={batch} />}
  </>;
}

function BatchDetail({ batch, busy, apply, perform, save, onUplc }: PanelProps & { batch: ExperimentBatch; onUplc(): void }) {
  const { request } = batch;
  const [conditionId, setConditionId] = useState("");
  const condition = batch.conditions.find((item) => item.id === conditionId) ??
    batch.conditions.find((item) => !batch.records.some((r) => r.conditionId === item.id)) ?? batch.conditions[0];
  const record = batch.records.find((item) => item.conditionId === condition.id);
  const clean = batch.conditions.every((item) => !item.issues.length);
  const simulations = request.mode === "simulation";
  return <>
    <Card title={request.name} actions={<>
      <button type="button" className="button secondary-button" disabled={busy}
        onClick={() => perform(() => save("实验批次-" + batch.sequence, "csv", csvBytes(batchTable(batch))))}>导出投料 CSV</button>
      <button type="button" className="button secondary-button" disabled={busy}
        onClick={() => perform(() => save("实验批次-" + batch.sequence, "xlsx", xlsxBytes(batchTable(batch))))}>导出投料 Excel</button>
    </>}>
      <div className="rx-settings-inline">
        <span className="rx-pill">{simulations ? "软件模拟" : "人工执行"}</span>
        <span>{batchStatus[batch.status]} · {batch.records.length}/{batch.conditions.length} 已登记</span>
      </div>
      <p className="rx-hint">创建于 {dateLabel(batch.createdAt)} · 计划执行人 {request.operator}</p>
      {batch.approval && <p className="rx-hint">审核 {batch.approval.reviewer} · {dateLabel(batch.approval.at)}
        {batch.startedAt && " · 开始 " + dateLabel(batch.startedAt)}
        {batch.finishedAt && " · 完成 " + dateLabel(batch.finishedAt)}</p>}
      <details className="rx-details" open><summary>用户录入的操作步骤</summary><div style={{ whiteSpace: "pre-wrap" }}>{request.protocol || "待录入"}</div></details>
      {batch.status === "draft" && <form onSubmit={formAction(perform, (data) =>
        apply({ type: "approveBatch", batchId: batch.id, reviewer: str(data, "reviewer") }))}>
        <div className="rx-settings-inline">
          <Field label="审核人"><input name="reviewer" required disabled={!clean || busy} /></Field>
          <button className="button primary-button" type="submit" disabled={!clean || !request.protocol || busy}>确认审核通过</button>
        </div>
        {(!clean || !request.protocol) && <p className="rx-warning">请核对操作步骤与投料清单中的待补参数。可取消草稿后重新设计。</p>}
      </form>}
      <div className="rx-actions">
        {batch.status === "approved" && <button className="button primary-button" disabled={busy} type="button"
          onClick={() => perform(async () => { await apply({ type: "startBatch", batchId: batch.id }); })}>
          {simulations ? "开始软件模拟记录" : "开始人工执行记录"}
        </button>}
        {["draft", "approved"].includes(batch.status) && <button className="button secondary-button" disabled={busy} type="button"
          onClick={() => perform(async () => {
            if (window.confirm("取消这个批次？其历史将保留。")) await apply({ type: "cancelBatch", batchId: batch.id });
          })}>取消批次</button>}
        {batch.status === "running" && <button className="button primary-button" disabled={busy || batch.records.length !== batch.conditions.length}
          type="button" onClick={() => perform(async () => { await apply({ type: "finishBatch", batchId: batch.id }); })}>结束批次</button>}
        {!!batch.records.length && <button type="button" className="button secondary-button" disabled={busy} onClick={onUplc}>进入 UPLC 分析</button>}
      </div>
    </Card>
    <Card title="实验矩阵">
      <DataTable headers={["实验编号", "位置", "平行", "条件", "液体名义体积 mL", "状态"]}>
        {batch.conditions.map((c) => <tr key={c.id}>
          <td><button type="button" className="button secondary-button" onClick={() => setConditionId(c.id)} disabled={busy}>{c.number}</button></td>
          <td>{c.position}</td><td>{c.replicate}</td><td>{formatCondition(c.values)}</td><td>{readable(c.volumeMl)}</td>
          <td>{c.issues.join("、") || (batch.records.some((r) => r.conditionId === c.id) ? "已登记" : "待执行")}</td>
        </tr>)}
      </DataTable>
    </Card>
    <Card title="投料与执行记录">
      <Field label="实验编号"><select value={condition.id} onChange={(event) => setConditionId(event.target.value)} disabled={busy}>
        {batch.conditions.map((item) => <option key={item.id} value={item.id}>{item.number} · {item.position}</option>)}
      </select></Field>
      <DataTable headers={["试剂", "质量 mg", "物质的量 mmol", "投料体积 mL", "投料液浓度 mol/L", "基准 eq"]}>
        {condition.charges.map((charge) => <tr key={charge.code}>
          <td>{charge.code} · {charge.name}</td><td>{readable(charge.massMg)}</td><td>{readable(charge.amountMmol)}</td>
          <td>{readable(charge.volumeMl)}</td><td>{readable(charge.concentrationMolL)}</td><td>{readable(charge.equivalents)}</td>
        </tr>)}
      </DataTable>
      {condition.issues.length > 0 && <p className="rx-warning">{condition.issues.join("、")}</p>}
      {record ? <details className="rx-details" open><summary>{simulations ? "模拟记录" : "实际执行记录"}</summary>
        <p>{record.operator} · {dateLabel(record.createdAt)}{record.durationMin !== undefined && " · " + record.durationMin + " min"}
          {record.cost !== undefined && " · 成本 " + record.cost}</p>
        <p>{record.observations || "未填写实验现象"}</p>
        <p>{record.actualCharges.map((charge) => charge.code + " " + charge.value + " " + charge.unit).join(" · ") || "未登记实际投料"}</p>
      </details> : batch.status === "running" && (
        <form className="rx-form" key={condition.id} onSubmit={formAction(perform, async (data) => {
          const actualCharges = condition.charges.flatMap((charge) => {
            const value = num(data, "amount-" + charge.code);
            return value === undefined ? [] : [{ code: charge.code, value, unit: str(data, "unit-" + charge.code) }];
          });
          await apply({ type: "saveRecord", batchId: batch.id, conditionId: condition.id, record: executionInput.parse({
            operator: str(data, "operator"), observations: str(data, "observations"), actualCharges,
            durationMin: num(data, "duration"), cost: num(data, "cost"),
          }) });
          setConditionId("");
        })}>
          <fieldset className="rx-fields" disabled={busy}>
            {condition.charges.map((charge) => <div className="rx-settings-inline" key={charge.code}>
              <Field label={charge.code + " 实际用量"}><input name={"amount-" + charge.code} type="number" step="any" min={0} required={!simulations} /></Field>
              <Field label={charge.code + " 单位"}><select name={"unit-" + charge.code} defaultValue={charge.volumeMl !== undefined ? "mL" : "mg"}>
                {["mg", "mL", "mmol"].map((unit) => <option key={unit}>{unit}</option>)}
              </select></Field>
            </div>)}
            <Field label="实验人员"><input name="operator" defaultValue={request.operator} required /></Field>
            <Field label="实际时间（min）"><input type="number" name="duration" step="any" min={0} /></Field>
            <Field label="试剂成本（项目统一货币）"><input type="number" name="cost" step="any" min={0} /></Field>
            <Field label="实验现象" wide><textarea name="observations" rows={2} /></Field>
            <div className="rx-wide rx-actions"><button className="button primary-button" type="submit">保存{simulations ? "模拟" : "实际"}记录</button></div>
          </fieldset>
        </form>
      )}
    </Card>
  </>;
}
