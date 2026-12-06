import { useEffect, useState } from "react";
import type { HplcAPI, HplcCalibrationInput } from "../../shared/hplc/ipc";
import { hplcNumber } from "../../shared/hplc/chemstation";
import { compoundKey, type HplcBatch, type HplcBatchSummary, type HplcCurve } from "../../shared/hplc/types";
import { HplcChartFrame, HplcCurvePlot } from "./HplcCharts";
import { HplcTable, NumberField, num, shortFile } from "./HplcParts";
import type { BatchOperation } from "./HplcWorkspace";

const reviewLabels = { pending: "待核验", reviewed: "已核验", embedded: "报告内嵌" } as const;
const blank: HplcCalibrationInput = { compound: "", source: "", points: [] };

function toForm(curve: HplcCurve | undefined): HplcCalibrationInput {
  if (!curve) return blank;
  const { id, compound, source, fileID, retentionMin, slope, intercept, correlation, residualSD, rangeMgMl, points } = curve;
  return { baseID: id, compound, source, fileID, retentionMin, slope, intercept, correlation, residualSD, rangeMgMl, points };
}

function curveLabel(curve: HplcCurve) {
  return curve.compound + " · " + reviewLabels[curve.review] + " · " + shortFile(curve.source);
}

function hasLinearEquation(curve: HplcCurve): boolean {
  return curve.slope !== undefined && Number.isFinite(curve.slope) &&
    curve.intercept !== undefined && Number.isFinite(curve.intercept);
}

function effectivePlotRange(curve: HplcCurve): [number, number] | undefined {
  if (curve.rangeMgMl) return curve.rangeMgMl;
  if (curve.points.length) {
    const xs = curve.points.map((point) => point.concentrationMgMl);
    const low = Math.min(...xs), high = Math.max(...xs);
    return low < high ? [low, high] : [0, Math.max(high, 0.5)];
  }
  if (hasLinearEquation(curve)) return [0, 0.5];
  return undefined;
}

function formatEquation(curve: HplcCurve): string {
  if (!hasLinearEquation(curve)) return "—";
  const sign = curve.intercept! < 0 ? " - " : " + ";
  return `Area = ${num(curve.slope)}·C${sign}${num(Math.abs(curve.intercept!))}`;
}

export function HplcCalibration({ batch, batches, api, disabled, operate, saveFile, onOriginal }: {
  batch: HplcBatch; batches: HplcBatchSummary[]; api: HplcAPI; disabled: boolean; operate: BatchOperation;
  saveFile(work: () => Promise<string | undefined>): Promise<void>; onOriginal(file: string): void;
}) {
  const [query, setQuery] = useState("");
  const [curveID, setCurveID] = useState("");
  const [version, setVersion] = useState<HplcCalibrationInput>();
  const [residuals, setResiduals] = useState(false);
  const [historyID, setHistoryID] = useState("");
  const [history, setHistory] = useState<HplcBatch>();
  const [historyCurveID, setHistoryCurveID] = useState("");
  const [historyError, setHistoryError] = useState("");
  const curves = batch.curves.filter((curve) => curveLabel(curve).toLowerCase().includes(query.trim().toLowerCase()));
  const curve = curves.find((item) => item.id === curveID) ?? curves[0];
  const historyOptions = (history?.curves ?? []).filter((item) => item.review !== "pending" &&
    (!curve || compoundKey(item.compound) === compoundKey(curve.compound)));
  const compare = historyOptions.find((item) => item.id === historyCurveID) ?? historyOptions[0];
  const traces = [curve, compare].filter((item): item is HplcCurve => !!item);
  const plotTraces = traces.map((item) => {
    const plotRange = effectivePlotRange(item);
    return plotRange && !item.rangeMgMl ? { ...item, rangeMgMl: plotRange } : item;
  });
  const usesDefaultRange = !residuals && traces.some((item) => !item.rangeMgMl && !item.points.length && hasLinearEquation(item));
  const canPlot = traces.some((item) => residuals
    ? item.points.some((point) => point.residual !== undefined)
    : Boolean(item.rangeMgMl || item.points.length || hasLinearEquation(item)));
  useEffect(() => {
    let active = true;
    setHistory(undefined);
    setHistoryError("");
    if (historyID) void api.get(historyID).then((value) => { if (active) setHistory(value); })
      .catch((error: unknown) => { if (active) setHistoryError(error instanceof Error ? error.message : String(error)); });
    return () => { active = false; };
  }, [api, historyID]);

  return <>
    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>标准曲线</h2><p>{batch.curves.length} 个版本</p></div>
        <button className="button primary-button" type="button" disabled={disabled} onClick={() => setVersion(blank)}>新建校准</button>
      </div>
      <div className="hplc-filters">
        <input type="search" aria-label="搜索曲线" placeholder="搜索物质、状态或来源" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="选择标准曲线" value={curve?.id ?? ""} disabled={!curves.length} onChange={(event) => setCurveID(event.target.value)}>
          {!curves.length && <option value="">无匹配曲线</option>}
          {curves.map((item) => <option key={item.id} value={item.id}>{curveLabel(item)}</option>)}
        </select>
      </div>
      {curve && <>
        <div className="hplc-row hplc-section-head hplc-curve-heading">
          <div><h3>{curve.compound}</h3><p className="hplc-path" title={curve.source}>{curve.source}</p></div>
          <div className="hplc-actions">
            {curve.fileID && <button type="button" className="button" onClick={() => onOriginal(curve.fileID!)}>保存来源原件</button>}
            <button type="button" className="button" disabled={disabled}
              onClick={() => setVersion(toForm(curve))}>{curve.review === "pending" ? "核验并建立版本" : "派生新版本"}</button>
          </div>
        </div>
        {curve.review === "pending" && <p className="hplc-inline-warning">请对照原件核验物质名和数值。待核验曲线不参与定量。</p>}
        <CurveValues curves={traces} />
        {curve.points.length > 0 && <details className="hplc-reference">
          <summary>校准点与残差 <span>{curve.points.length}</span></summary>
          <HplcTable label="校准点与残差" header={["浓度 (mg/mL)", "实测峰面积", "面积残差"]}
            rows={curve.points.map((point) => [num(point.concentrationMgMl), num(point.area), num(point.residual)])} />
        </details>}
      </>}
      {!curve && <p className="hplc-caption">可从 PDF、Excel、图片导入，也可从原件录入标准点。</p>}
    </section>
    {version && <CalibrationForm key={version.baseID ?? "new"} value={version} batch={batch} disabled={disabled}
      onCancel={() => setVersion(undefined)} onSave={async (values) => {
        const next = await operate(() => api.calibration(batch.id, batch.revision, values));
        if (next) { setCurveID(next.curves.at(-1)?.id ?? ""); setQuery(""); setVersion(undefined); }
      }} />}
    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>校准图与历史对比</h2></div>
        <label className="hplc-check"><input type="checkbox" checked={residuals} onChange={(e) => setResiduals(e.target.checked)} />显示残差图</label>
      </div>
      <div className="hplc-filters">
        <select aria-label="历史校准批次" value={historyID} onChange={(e) => { setHistoryID(e.target.value); setHistoryCurveID(""); }}>
          <option value="">选择历史批次</option>
          {batches.filter((item) => item.id !== batch.id).map((item) => <option key={item.id} value={item.id}>{item.name} · {new Date(item.createdAt).toLocaleString("zh-CN")}</option>)}
        </select>
        {historyID && <select aria-label="历史标准曲线" value={compare?.id ?? ""} disabled={!historyOptions.length}
          onChange={(event) => setHistoryCurveID(event.target.value)}>
          {!historyOptions.length && <option value="">暂无同物质的已核验曲线</option>}
          {historyOptions.map((item) => <option key={item.id} value={item.id}>{curveLabel(item)}</option>)}
        </select>}
        {history && compare && <button className="button" type="button" disabled={disabled} onClick={async () => {
          const next = await operate(() => api.useCurve(batch.id, batch.revision, history.id, compare.id));
          if (next) { setCurveID(next.curves.at(-1)?.id ?? ""); setQuery(""); }
        }}>复制历史曲线到本批</button>}
      </div>
      {historyError && <p className="hplc-inline-warning" role="alert">{historyError}</p>}
      {canPlot ? <>
        <HplcChartFrame title="标准曲线图" legend={traces.map((item, i) => item.compound + (i === 0 ? " · 本批" : " · 历史"))}
          onExport={(kind, data) => void saveFile(async () => api.export(compare && history ? [batch.id, history.id] : [batch.id], kind, await data()))}>
          <HplcCurvePlot curves={plotTraces} residuals={residuals} />
        </HplcChartFrame>
        {usesDefaultRange && <p className="hplc-caption">当前内嵌方程未登记浓度上下限，默认按 0 – 0.5 mg/mL 区间绘制线性曲线 Area = m·C + b。</p>}
      </> : <p className="hplc-caption">{residuals ? "需有拟合标准点才能绘制残差图。" : "录入线性方程（斜率 m 与截距 b）、校准范围或标准点后即可绘图。"}</p>}
    </section>
  </>;
}

function CurveValues({ curves }: { curves: HplcCurve[] }) {
  return <HplcTable label="曲线参数" header={["物质", "版本", "线性方程", "斜率 m", "截距 b", "Correlation", "R²", "残差 SD", "RT (min)", "范围 (mg/mL)"]}
    rows={curves.map((curve) => [curve.compound, reviewLabels[curve.review], formatEquation(curve), num(curve.slope), num(curve.intercept),
      num(curve.correlation), num(curve.r2), num(curve.residualSD), num(curve.retentionMin),
      curve.rangeMgMl ? curve.rangeMgMl.map(num).join(" – ") : "未登记"])} />;
}

function CalibrationForm({ value, batch, disabled, onCancel, onSave }: {
  value: HplcCalibrationInput; batch: HplcBatch; disabled: boolean; onCancel(): void; onSave(input: HplcCalibrationInput): Promise<void>;
}) {
  const [form, setForm] = useState(value);
  const [fit, setFit] = useState(!value.slope || !!value.points.length);
  const [low, setLow] = useState(value.rangeMgMl?.[0]);
  const [high, setHigh] = useState(value.rangeMgMl?.[1]);
  const [pointText, setPointText] = useState(value.points.map((point) => point.concentrationMgMl + ", " + point.area).join("\n"));
  const [error, setError] = useState("");
  const update = (values: Partial<HplcCalibrationInput>) => setForm((previous) => ({ ...previous, ...values }));
  return <section className="hplc-card">
    <div className="hplc-section-head"><h2>{value.baseID ? "新曲线版本" : "新建校准"}</h2></div>
    <form onSubmit={(event) => {
      event.preventDefault();
      setError("");
      const points = [];
      if (fit) for (const line of pointText.trim().split(/\r?\n/).filter((line) => line.trim())) {
        const fields = line.trim().split(/[,，;\t ]+/);
        const concentrationMgMl = hplcNumber(fields[0]), area = hplcNumber(fields[1]);
        if (fields.length !== 2 || concentrationMgMl === undefined || area === undefined || concentrationMgMl < 0 || area < 0) {
          setError("每行须包含可读的非负标准浓度与峰面积。"); return;
        }
        points.push({ concentrationMgMl, area });
      }
      if (!fit && ((low === undefined) !== (high === undefined))) { setError("请填写上下限，或将两个范围字段一并留空。"); return; }
      void onSave({ ...form, points, rangeMgMl: !fit && low !== undefined && high !== undefined ? [low, high] : undefined });
    }}>
      <div className="hplc-fields">
        <label className="hplc-field">物质名称<input value={form.compound} required maxLength={240} onChange={(e) => update({ compound: e.target.value })} /></label>
        <label className="hplc-field">溯源备注<input value={form.source} required maxLength={1_000} placeholder="报告、页码或校准记录"
          onChange={(e) => update({ source: e.target.value })} /></label>
        <NumberField label="标准 RT (min)" value={form.retentionMin} onChange={(retentionMin) => update({ retentionMin })} min={0} />
        <label className="hplc-field">拟合方式<select value={fit ? "fit" : "equation"} onChange={(e) => setFit(e.target.value === "fit")}>
          <option value="fit">由实测标准点拟合</option><option value="equation">记录报告方程</option></select></label>
        <label className="hplc-field">来源文件<select value={form.fileID ?? ""} onChange={(e) => update({ fileID: e.target.value || undefined })}>
          <option value="">仅记录溯源备注</option>
          {batch.files.filter((item) => item.sha256 && item.format !== "archive").map((item) =>
            <option key={item.id} value={item.id}>{shortFile(item.path)}</option>)}
        </select></label>
      </div>
      {fit ? <label className="hplc-field hplc-points">实测标准点（每行浓度 mg/mL、面积）
        <textarea rows={5} value={pointText} required placeholder={"0.010, 106.180\n0.050, 544.130\n0.100, 1063.000"}
          onChange={(e) => setPointText(e.target.value)} />
      </label> : <div className="hplc-fields hplc-points">
        <NumberField label="斜率 m" value={form.slope} min={0} required onChange={(slope) => update({ slope })} />
        <NumberField label="截距 b" value={form.intercept} required onChange={(intercept) => update({ intercept })} />
        <NumberField label="Correlation" value={form.correlation} min={-1} max={1} onChange={(correlation) => update({ correlation })} />
        <NumberField label="残差 SD" value={form.residualSD} min={0} onChange={(residualSD) => update({ residualSD })} />
        <NumberField label="范围下限 (mg/mL)" value={low} min={0} onChange={setLow} />
        <NumberField label="范围上限 (mg/mL)" value={high} min={0} onChange={setHigh} />
      </div>}
      {error && <p className="hplc-inline-warning" role="alert">{error}</p>}
      <div className="hplc-actions"><button type="button" className="button" onClick={onCancel}>取消</button>
        <button type="submit" className="button primary-button" disabled={disabled}>保存校准新版本</button></div>
    </form>
  </section>;
}
