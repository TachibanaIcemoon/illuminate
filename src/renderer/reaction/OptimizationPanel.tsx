import { useState } from "react";
import { metrics, optimizationInput, type Metric } from "../../shared/reaction/optimizer";
import { csvBytes } from "./files";
import { metricNames } from "./ResultsPanel";
import { Card, DataTable, Field, dateLabel, formAction, formatCondition, num, readable, str, type PanelProps } from "./ui";

export function OptimizationPanel({ project, busy, apply, perform, save, onDesign }: PanelProps & { onDesign(): void }) {
  const [objective, setObjective] = useState<string[]>(["yieldPct"]);
  const [runId, setRunId] = useState("");
  const run = project.optimizationRuns.find((item) => item.id === runId) ?? project.optimizationRuns.at(-1);
  return <>
    <Card title="下一轮条件推荐" hint="从已完成的人工实验中使用有依据的指标。测量不足时选择条件覆盖，数据充分时使用 Matérn GP 与期望改进。">
      <form onSubmit={formAction(perform, async (data) => {
        const input = optimizationInput.parse({
          screeningId: str(data, "screeningId"), count: num(data, "count"), analyte: str(data, "analyte") || undefined,
          objectives: objective.map((metric) => ({ metric, direction: str(data, metric + "Direction"), weight: num(data, metric + "Weight") })),
        });
        const next = await apply({ type: "optimize", input });
        setRunId(next.optimizationRuns.at(-1)!.id);
      })}>
        <fieldset className="rx-fields" disabled={busy}>
          <Field label="当前候选来源"><select name="screeningId" required defaultValue={project.screenings.at(-1)?.id}>
            {!project.screenings.length && <option value="">请在实验设计中生成候选条件</option>}
            {project.screenings.toReversed().map((item) => <option value={item.id} key={item.id}>
              {dateLabel(item.createdAt)} · {item.request.design} · {item.selected.length} 条
            </option>)}
          </select></Field>
          <Field label="建议实验数"><input type="number" name="count" min={1} max={48} defaultValue={4} required /></Field>
          {project.results.length > 0 && <Field label="目标产物"><select name="analyte" defaultValue="">
            <option value="">使用项目内唯一的待测产物</option>
            {[...new Set(project.results.map((item) => item.product.analyte))].map((name) => <option key={name}>{name}</option>)}
          </select></Field>}
          <div className="rx-wide rx-fields">
            {metrics.map((metric) => <div key={metric} className="rx-column">
              <label className="rx-checkbox"><input type="checkbox" checked={objective.includes(metric)} onChange={(event) => {
                setObjective(event.target.checked ? [...objective, metric] : objective.filter((value) => value !== metric));
              }} />{metricNames[metric]}</label>
              {objective.includes(metric) && <>
                <Field label={metricNames[metric] + "方向"}><select name={metric + "Direction"}
                  defaultValue={metric === "durationMin" || metric === "cost" ? "minimize" : "maximize"}>
                  <option value="maximize">最大化</option><option value="minimize">最小化</option>
                </select></Field>
                <Field label={metricNames[metric] + "权重"}><input type="number" name={metric + "Weight"} step="any" min={0.000001} max={100} defaultValue={1} required /></Field>
              </>}
            </div>)}
          </div>
          <div className="rx-wide rx-actions"><button className="button primary-button" type="submit" disabled={!objective.length || !project.screenings.length}>计算下一轮推荐</button></div>
        </fieldset>
      </form>
    </Card>
    {run && <Card title="优化历史" actions={<button className="button secondary-button" type="button" disabled={busy} onClick={() => perform(() =>
      save("下一轮推荐", "csv", csvBytes([["condition", "expectedImprovement", "strategy", "review"],
        ...run.recommendations.map((item) => [formatCondition(item.values), item.expectedImprovement, run.strategy, run.review?.decision])])))}>导出推荐 CSV</button>}>
      <Field label="优化轮次"><select value={run.id} onChange={(event) => setRunId(event.target.value)}>
        {project.optimizationRuns.map((item, i) => <option key={item.id} value={item.id}>#{i + 1} · {dateLabel(item.createdAt)}</option>)}
      </select></Field>
      <p className="rx-hint">{run.input.objectives.map(({ metric, direction, weight }) =>
        metricNames[metric as Metric] + " " + (direction === "maximize" ? "↑" : "↓") + " ×" + weight).join(" · ")}</p>
      <p className="rx-hint">{run.strategy === "initial-exploration"
        ? "初始探索 · 观测数量或变化不足，按条件空间距离选取建议。"
        : "Matérn 5/2 + EI · 期望改进使用标准化目标值。"}
        {" "}有效条件 {run.trainingConditions} · GP 训练条件 {run.modelConditions}</p>
      <DataTable headers={["建议条件", "期望改进"]}>
        {run.recommendations.map((item) => <tr key={item.key}><td>{formatCondition(item.values)}</td><td>{readable(item.expectedImprovement)}</td></tr>)}
      </DataTable>
      {!!run.paretoKeys.length && <details className="rx-details"><summary>已测条件 Pareto 前沿 · {run.paretoKeys.length}</summary>
        <ul className="rx-list">{run.paretoKeys.map((key) => <li key={key}>{key}</li>)}</ul>
      </details>}
      <details className="rx-details"><summary>训练记录 ID · {run.trainingIds.length}</summary><pre>{run.trainingIds.join("\n")}</pre></details>
      {run.review ? <div className="rx-settings-inline">
        <span>{run.review.reviewer} · {dateLabel(run.review.at)} · {run.review.decision === "accepted" ? "已接受" : "已拒绝"}</span>
        {run.review.decision === "accepted" && <button className="button primary-button" type="button" onClick={onDesign}>在实验设计中选择本轮建议</button>}
      </div> : <form key={run.id} onSubmit={formAction(perform, (data) => apply({
        type: "reviewOptimization", runId: run.id, decision: str(data, "decision") as "accepted" | "rejected",
        reviewer: str(data, "reviewer"), note: str(data, "note"),
      }))}>
        <fieldset disabled={busy} className="rx-fields">
          <Field label="审核人"><input required name="reviewer" /></Field>
          <Field label="审核决定"><select name="decision"><option value="accepted">接受建议</option><option value="rejected">拒绝建议</option></select></Field>
          <Field label="审核备注"><input name="note" /></Field>
          <div className="rx-wide rx-actions"><button type="submit" className="button primary-button">保存优化审核</button></div>
        </fieldset>
      </form>}
    </Card>}
  </>;
}
