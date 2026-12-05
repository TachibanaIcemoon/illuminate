import { useMemo, useState } from "react";
import { latestMeasurements } from "../../shared/reaction/project";
import { average, replicateStatistics } from "../../shared/reaction/quantitation";
import type { AnalyticalResult, ExperimentBatch, ExperimentCondition } from "../../shared/reaction/schema";
import { defaultHeatmap, heatmap } from "../scientific/math";
import { HeatmapPlot } from "../scientific/HeatmapPlot";
import type { NumericPlot } from "../scientific/types";
import { csvBytes } from "./files";
import { ReactionPlot } from "./ReactionPlot";
import { Card, DataTable, Field, dateLabel, formatCondition, percent, readable, type PanelProps } from "./ui";

export const metricNames = {
  yieldPct: "产率 (%)", selectivityPct: "目标选择性 (%)", conversionPct: "转化率 (%)",
  durationMin: "实际时间 (min)", cost: "试剂成本",
};
const indicators = { ...metricNames, concentration: "目标浓度 (mmol/L)" };
type Metric = keyof typeof indicators;
type Row = { result: AnalyticalResult; batch: ExperimentBatch; condition: ExperimentCondition; value?: number };

function correlation(pairs: { x: number; y: number }[]): number | undefined {
  if (pairs.length < 3) return undefined;
  const x = average(pairs.map((p) => p.x)), y = average(pairs.map((p) => p.y));
  const sxx = pairs.reduce((sum, p) => sum + (p.x - x) ** 2, 0);
  const syy = pairs.reduce((sum, p) => sum + (p.y - y) ** 2, 0);
  const sxy = pairs.reduce((sum, p) => sum + (p.x - x) * (p.y - y), 0);
  return sxx > 0 && syy > 0 ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : undefined;
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b), n = sorted.length;
  return (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
}

export function ResultsPanel(props: PanelProps) {
  const { project, busy, perform, save } = props;
  const [metric, setMetric] = useState<Metric>("yieldPct");
  const [batchFilter, setBatchFilter] = useState("");
  const [analyte, setAnalyte] = useState("");
  const [mode, setMode] = useState<"manual" | "simulation">(project.isDemo ? "simulation" : "manual");
  const [x, setX] = useState("");
  const [y, setY] = useState("");
  const [kind, setKind] = useState<"scatter" | "bar" | "line" | "heatmap">("scatter");
  const [resultId, setResultId] = useState("");
  const conditions = useMemo(() => new Map(project.batches.flatMap((batch) =>
    batch.conditions.map((condition) => [condition.id, { batch, condition }] as const))), [project.batches]);
  const all = latestMeasurements(project).flatMap((result): Row[] => {
    const found = conditions.get(result.input.conditionId);
    if (!found || (batchFilter && found.batch.id !== batchFilter) || found.batch.request.mode !== mode ||
      (analyte && result.product.analyte !== analyte)) return [];
    const record = found.batch.records.find((record) => record.conditionId === found.condition.id);
    const value = metric === "concentration" ? result.product.reactionConcentrationMm :
      metric === "cost" || metric === "durationMin" ? record?.[metric] : result[metric];
    return [{ ...found, result, value }];
  });
  const finite = all.filter((row): row is Row & { value: number } => row.value !== undefined);
  const result = project.results.find((item) => item.id === resultId) ?? all.at(-1)?.result;
  const factors = [...new Set(all.flatMap(({ condition }) => Object.keys(condition.values)))];
  const xFactor = factors.includes(x) ? x : "";
  const numericFactors = factors.filter((key) => finite.some((row) => typeof row.condition.values[key] === "number"));
  const heatX = numericFactors.includes(x) ? x : numericFactors[0];
  const heatY = numericFactors.includes(y) && y !== heatX ? y : numericFactors.find((key) => key !== heatX);
  const categories = xFactor ? [...new Set(finite.map((row) => row.condition.values[xFactor])
    .filter((value): value is string => typeof value === "string"))] : [];
  const toAxes = (row: Row & { value: number }, i: number) => {
    if (!xFactor) return { x: i + 1, y: row.value };
    const value = row.condition.values[xFactor];
    if (value === undefined) return undefined;
    return { x: typeof value === "number" ? value : categories.indexOf(value) + 1, y: row.value };
  };
  const seriesByBatch = new Map<string, NumericPlot["series"][number]>();
  finite.forEach((row, i) => {
    const axes = toAxes(row, i);
    if (!axes) return;
    const series = seriesByBatch.get(row.batch.id) ?? { name: row.batch.request.name, points: [] };
    series.points.push(axes);
    seriesByBatch.set(row.batch.id, series);
  });
  const plot: NumericPlot = {
    title: indicators[metric], xLabel: xFactor || "实验序号", yLabel: indicators[metric],
    kind: kind === "heatmap" ? "scatter" : kind,
    series: [...seriesByBatch.values()].map((series) => ({ ...series, points: series.points.toSorted((a, b) => a.x - b.x) })),
  };
  const r = xFactor && !categories.length
    ? correlation(finite.flatMap((row) => typeof row.condition.values[xFactor] === "number"
      ? [{ x: row.condition.values[xFactor] as number, y: row.value }] : []))
    : undefined;
  const heatRows = heatX && heatY ? finite.flatMap((row) => {
    const values = row.condition.values;
    return typeof values[heatX] === "number" && typeof values[heatY] === "number" ? [[values[heatX], values[heatY], row.value]] : [];
  }) : [];
  const map = kind === "heatmap" && heatX && heatY && heatRows.length
    ? heatmap({ id: "reaction", title: indicators[metric], format: "反应定量", columns: [heatX, heatY, indicators[metric]], rows: heatRows, notes: [] },
      { ...defaultHeatmap(), binsX: 10, binsY: 10, rendering: "grid" })
    : undefined;

  const values = finite.map((row) => row.value);
  const mid = values.length ? median(values) : 0;
  const mad = values.length ? median(values.map((value) => Math.abs(value - mid))) : 0;
  const sigma = (value: number | undefined) => value !== undefined && values.length >= 5 && mad > 1e-12 &&
    0.67449 * Math.abs(value - mid) / mad > 3.5;
  const groups = new Map<string, { batch: string; condition: ExperimentCondition; values: number[] }>();
  for (const row of all) {
    const key = row.batch.id + ":" + row.condition.key;
    const group = groups.get(key) ?? { batch: row.batch.request.name, condition: row.condition, values: [] };
    if (row.value !== undefined) group.values.push(row.value);
    groups.set(key, group);
  }
  return <>
    <Card title="多轮实验比较" hint="每个实验纳入最近一次有效关联的定量记录。可按批次筛选，并在历史记录中查看更早版本。">
      <div className="rx-fields">
        <Field label="数据来源"><select value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); setBatchFilter(""); setResultId(""); }}>
          <option value="manual">人工实验</option><option value="simulation">模拟或合成数据</option>
        </select></Field>
        <Field label="批次"><select value={batchFilter} onChange={(event) => { setBatchFilter(event.target.value); setResultId(""); }}>
          <option value="">全部批次</option>
          {project.batches.filter((batch) => batch.request.mode === mode).map((item) => <option value={item.id} key={item.id}>{item.request.name}</option>)}
        </select></Field>
        <Field label="分析指标"><select value={metric} onChange={(event) => setMetric(event.target.value as Metric)}>
          {Object.entries(indicators).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></Field>
        <Field label="待测物"><select value={analyte} onChange={(event) => { setAnalyte(event.target.value); setResultId(""); }}>
          <option value="">全部待测物</option>
          {[...new Set(project.results.map((item) => item.product.analyte))].map((name) => <option key={name}>{name}</option>)}
        </select></Field>
        <Field label="图表类型"><select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
          <option value="scatter">散点图</option><option value="line">趋势线</option><option value="bar">柱状图</option><option value="heatmap">热图</option>
        </select></Field>
        <Field label="横轴">
          <select value={kind === "heatmap" ? (heatX ?? "") : xFactor} onChange={(event) => setX(event.target.value)}>
            {kind !== "heatmap" && <option value="">实验序号</option>}
            {(kind === "heatmap" ? numericFactors : factors).map((factor) => <option value={factor} key={factor}>{factor}</option>)}
          </select>
        </Field>
        {kind === "heatmap" && <Field label="纵轴"><select value={heatY ?? ""} onChange={(event) => setY(event.target.value)}>
          {numericFactors.filter((factor) => factor !== heatX).map((factor) => <option key={factor}>{factor}</option>)}
        </select></Field>}
      </div>
      {kind === "heatmap" ? (map ? <ReactionPlot controls={props} name="条件热图">
        <HeatmapPlot result={map} palette="viridis" reverse={false} />
      </ReactionPlot> : <p className="rx-hint">热图需要两个数值变量与对应的测量。</p>) :
        (finite.length ? <ReactionPlot controls={props} name="实验结果" plot={plot} /> : <p className="rx-hint">没有匹配的已定量结果。</p>)}
      {!!categories.length && <p className="rx-hint">{categories.map((c, i) => (i + 1) + " = " + c).join(" · ")}</p>}
      {r !== undefined && <p className="rx-hint">Pearson r = {readable(r)} · {xFactor} 与 {indicators[metric]}</p>}
    </Card>
    <Card title="定量结果" actions={<button type="button" className="button secondary-button" disabled={busy || !all.length}
      onClick={() => perform(() => save("反应定量结果", "csv", csvBytes([
        ["experiment", "batch", "mode", "conditions", "analyte", "concentrationMm", "amountMmol", "yieldPct", "conversionPct",
          "selectivityPct", "source", "curveId", "peakArea", "internalArea", "dilutionFactor", "initialSubstrateMmol", "reactionVolumeMl", "flags"],
        ...all.map(({ result: r, condition, batch }) => [condition.number, batch.request.name, batch.request.mode, formatCondition(condition.values),
          r.product.analyte, r.product.reactionConcentrationMm, r.product.amountMmol, r.yieldPct, r.conversionPct, r.selectivityPct,
          r.input.raw.name, r.product.calibrationId, r.input.peaks[r.product.peakIndex].area,
          r.product.internalPeakIndex === undefined ? undefined : r.input.peaks[r.product.internalPeakIndex].area, r.input.dilutionFactor,
          r.input.initialSubstrateMmol, r.input.reactionVolumeMl, r.flags.join(" · ")])])))}>导出结果 CSV</button>}>
      <DataTable headers={["实验", "批次", "产物含量 mmol", "产率", "转化率", "目标选择性", "质量检查"]}>
        {all.map(({ result, condition, batch, value }) => <tr key={result.id}>
          <td><button className="button secondary-button" type="button" onClick={() => setResultId(result.id)}>{condition.number}</button></td>
          <td>{batch.request.name}</td><td>{readable(result.product.amountMmol)}</td><td>{percent(result.yieldPct)}</td>
          <td>{percent(result.conversionPct)}</td><td>{percent(result.selectivityPct)}</td>
          <td>{[...result.flags, ...(sigma(value) ? ["相对当前组的异常值候选"] : [])].join(" · ") || "—"}</td>
        </tr>)}
      </DataTable>
    </Card>
    <Card title="平行实验统计" hint="按批次和条件分组，标准差为样本标准差。单次测量只显示均值。">
      <DataTable headers={["批次", "条件", "有效 n", "均值", "标准差"]}>
        {[...groups].map(([key, group]) => {
          const stats = replicateStatistics(group.values);
          return <tr key={key}><td>{group.batch}</td><td>{formatCondition(group.condition.values)}</td>
            <td>{stats.n}</td><td>{readable(stats.mean)}</td><td>{readable(stats.sd)}</td></tr>;
        })}
      </DataTable>
    </Card>
    {result && <ResultDetail key={result.id} result={result} project={project}
      label={conditions.get(result.input.conditionId)?.condition.number ?? "实验"} setResultId={setResultId} />}
  </>;
}

function ResultDetail({ result, label, project, setResultId }: {
  result: AnalyticalResult; label: string; project: PanelProps["project"]; setResultId(id: string): void;
}) {
  const { input, product } = result;
  const totalByproduct = result.byproducts.reduce((sum, item) => sum + (item.amountMmol ?? 0), 0);
  const history = project.results.filter((item) => item.input.conditionId === input.conditionId);
  return <Card title={"定量追溯 · " + label}>
    {history.length > 1 && <Field label="历史定量版本"><select value={result.id} onChange={(event) => setResultId(event.target.value)}>
      {history.map((item, i) => <option value={item.id} key={item.id}>#{i + 1} · {dateLabel(item.createdAt)}</option>)}
    </select></Field>}
    <p className="rx-hint">{input.raw.name} · 稀释 {input.dilutionFactor} 倍 · 初始底物 {readable(input.initialSubstrateMmol)} mmol · 体积 {readable(input.reactionVolumeMl)} mL</p>
    <p className="rx-hint">剩余底物 {readable(result.remainingSubstrateMmol)} mmol · {input.measuredSubstrate?.evidence ?? input.samplePreparation}</p>
    <DataTable headers={["待测物", "原始峰面积", "内标面积", "进样浓度 mmol/L", "反应浓度 mmol/L", "量 mmol", "曲线来源"]}>
      {[product, ...(result.substrate ? [result.substrate] : []), ...result.byproducts].map((item) => {
        const curve = project.curves.find((curve) => curve.id === item.calibrationId);
        return <tr key={item.analyte}><td>{item.analyte}</td><td>{readable(input.peaks[item.peakIndex].area)}</td>
          <td>{item.internalPeakIndex === undefined ? "—" : readable(input.peaks[item.internalPeakIndex].area)}</td>
          <td>{readable(item.sampleConcentrationMm)}</td><td>{readable(item.reactionConcentrationMm)}</td><td>{readable(item.amountMmol)}</td>
          <td>{curve?.name} · {curve?.source}</td></tr>;
      })}
    </DataTable>
    {!!result.byproducts.length && <div>
      <p className="rx-hint">已测副产物摩尔分布 {totalByproduct > 0 ? result.byproducts.map((item) => item.analyte + " " +
        percent(item.amountMmol === undefined ? undefined : 100 * item.amountMmol / totalByproduct)).join(" · ") : "待计算"}</p>
    </div>}
    <details className="rx-details"><summary>计算依据与原始记录</summary><pre>{JSON.stringify({ input, calibrations: project.curves
      .filter((curve) => [result.product, ...result.byproducts, ...(result.substrate ? [result.substrate] : [])]
        .some((item) => item.calibrationId === curve.id)), flags: result.flags }, null, 2)}</pre></details>
  </Card>;
}
