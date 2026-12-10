import { useState } from "react";
import { metrics, optimizationInput, type Metric } from "../../shared/reaction/optimizer";
import { isPhotoreactionProject, PHOTOREACTION_OPTIMIZATION_PRESETS } from "../../shared/reaction/photoreaction-bo";
import { csvBytes } from "./files";
import { metricNames } from "./ResultsPanel";
import { Card, DataTable, Field, dateLabel, formAction, formatCondition, readable, str, type PanelProps } from "./ui";

const DEFAULT_DIRECTIONS: Record<Metric, "maximize" | "minimize"> = {
  yieldPct: "maximize",
  selectivityPct: "maximize",
  conversionPct: "maximize",
  durationMin: "minimize",
  cost: "minimize",
};

const DEFAULT_WEIGHTS: Record<Metric, number> = {
  yieldPct: 1,
  selectivityPct: 1,
  conversionPct: 1,
  durationMin: 1,
  cost: 1,
};

export function OptimizationPanel({ project, busy, apply, perform, save, onDesign }: PanelProps & { onDesign(): void }) {
  const showPhotoPresets = isPhotoreactionProject(project);
  const availableAnalytes = [
    ...new Set([
      ...project.results.map((item) => item.product.analyte),
      ...(showPhotoPresets
        ? PHOTOREACTION_OPTIMIZATION_PRESETS.map((preset) => preset.analyte).filter(Boolean)
        : []),
    ]),
  ];
  const initialPreset = showPhotoPresets ? PHOTOREACTION_OPTIMIZATION_PRESETS[0] : undefined;

  const [activePresetId, setActivePresetId] = useState<string | undefined>(initialPreset?.id);
  const [count, setCount] = useState<number>(initialPreset?.count ?? 4);
  const [analyte, setAnalyte] = useState<string>(() =>
    initialPreset?.analyte && availableAnalytes.includes(initialPreset.analyte) ? initialPreset.analyte : "",
  );
  const [objective, setObjective] = useState<Metric[]>(() =>
    initialPreset ? initialPreset.objectives.map((item) => item.metric) : ["yieldPct"],
  );
  const [directions, setDirections] = useState<Record<Metric, "maximize" | "minimize">>(() => {
    const next = { ...DEFAULT_DIRECTIONS };
    if (initialPreset) {
      for (const item of initialPreset.objectives) next[item.metric] = item.direction;
    }
    return next;
  });
  const [weights, setWeights] = useState<Record<Metric, number>>(() => {
    const next = { ...DEFAULT_WEIGHTS };
    if (initialPreset) {
      for (const item of initialPreset.objectives) next[item.metric] = item.weight;
    }
    return next;
  });
  const [runId, setRunId] = useState("");
  const run = project.optimizationRuns.find((item) => item.id === runId) ?? project.optimizationRuns.at(-1);
  const activePreset = PHOTOREACTION_OPTIMIZATION_PRESETS.find((item) => item.id === activePresetId);

  function selectPreset(preset: (typeof PHOTOREACTION_OPTIMIZATION_PRESETS)[number]) {
    setActivePresetId(preset.id);
    setCount(preset.count);
    setAnalyte(preset.analyte && availableAnalytes.includes(preset.analyte) ? preset.analyte : "");
    setObjective(preset.objectives.map((item) => item.metric));
    setDirections((prev) => {
      const next = { ...prev };
      for (const item of preset.objectives) next[item.metric] = item.direction;
      return next;
    });
    setWeights((prev) => {
      const next = { ...prev };
      for (const item of preset.objectives) next[item.metric] = item.weight;
      return next;
    });
  }

  return <>
    <Card title="下一轮条件推荐" hint="从已完成的人工实验中使用有依据的指标。测量不足时选择条件覆盖，数据充分时使用 Matérn GP 与期望改进。">
      {showPhotoPresets && (
        <div style={{ marginBottom: 12 }}>
          <div className="rx-field" style={{ marginBottom: 6 }}>
            <span>多目标寻优策略一键预设</span>
          </div>
          <div className="rx-actions" role="group" aria-label="多目标寻优策略一键预设">
            {PHOTOREACTION_OPTIMIZATION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={preset.id === activePresetId ? "button primary-button" : "button secondary-button"}
                aria-pressed={preset.id === activePresetId}
                disabled={busy}
                onClick={() => selectPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {activePreset && <p className="rx-hint" style={{ marginTop: 6 }}>{activePreset.description}</p>}
        </div>
      )}
      <form onSubmit={formAction(perform, async (data) => {
        const input = optimizationInput.parse({
          screeningId: str(data, "screeningId"),
          count,
          analyte: analyte || undefined,
          objectives: objective.map((metric) => ({
            metric,
            direction: directions[metric],
            weight: weights[metric],
          })),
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
          <Field label="建议实验数">
            <input
              type="number"
              name="count"
              min={1}
              max={48}
              value={count}
              onChange={(event) => {
                setCount(Math.max(1, Math.min(48, Number(event.target.value) || 1)));
                setActivePresetId(undefined);
              }}
              required
            />
          </Field>
          {(project.results.length > 0 || showPhotoPresets) && <Field label="目标产物"><select
            name="analyte"
            value={analyte}
            onChange={(event) => {
              setAnalyte(event.target.value);
              setActivePresetId(undefined);
            }}>
            <option value="">使用项目内唯一的待测产物</option>
            {availableAnalytes.map((name) => <option key={name} value={name}>{name}</option>)}
          </select></Field>}
          <div className="rx-wide rx-fields">
            {metrics.map((metric) => <div key={metric} className="rx-column">
              <label className="rx-checkbox"><input type="checkbox" checked={objective.includes(metric)} onChange={(event) => {
                setObjective(event.target.checked ? [...objective, metric] : objective.filter((value) => value !== metric));
                setActivePresetId(undefined);
              }} />{metricNames[metric]}</label>
              {objective.includes(metric) && <>
                <Field label={metricNames[metric] + "方向"}><select
                  name={metric + "Direction"}
                  value={directions[metric]}
                  onChange={(event) => {
                    setDirections({ ...directions, [metric]: event.target.value as "maximize" | "minimize" });
                    setActivePresetId(undefined);
                  }}>
                  <option value="maximize">最大化</option><option value="minimize">最小化</option>
                </select></Field>
                <Field label={metricNames[metric] + "权重"}><input
                  type="number"
                  name={metric + "Weight"}
                  step="any"
                  min={0.000001}
                  max={100}
                  value={weights[metric]}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    setWeights({ ...weights, [metric]: Number.isFinite(parsed) ? parsed : 1 });
                    setActivePresetId(undefined);
                  }}
                  required
                /></Field>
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
