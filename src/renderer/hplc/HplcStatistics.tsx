import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import {chromatographyTable} from "../calculator/transfer";
import { groupStatistics, HPLC_TOTAL_PEAKS, hplcMetricLabels, metricValue, type HplcGroupKey, type HplcMetric } from "../../shared/hplc/analysis";
import type { HplcAPI, HplcExportKind, HplcStatisticsAPI } from "../../shared/hplc/ipc";
import { compoundKey, type HplcBatch, type HplcBatchSummary, type HplcConfig, type HplcResult } from "../../shared/hplc/types";
import { hplcSampleStatistics, resolveHplcStatisticsPreset } from "../../shared/hplc/statistics";
import type { HplcStatisticsPresetInput, HplcStatisticsSettings } from "../../shared/hplc/statistics-layout";
import { suggestedHplcTemplateConfig } from "../../shared/hplc/statistics-template";
import { HplcBars, HplcChartFrame, type ChartCategory } from "./HplcCharts";
import { downloadBlob } from "../utils/download";
import { HplcTable, num, shortFile } from "./HplcParts";
import { HplcSampleStatistics, sampleLayout, sampleExportSheet, type SubstrateMetricMode } from "./HplcSampleStatistics";
import { HplcResultBar, type ResultView } from "./HplcResults";
import { HplcTrendChart, type HplcCurveAIProps, type HplcPlotKind } from "./HplcTrends";
import { batchTrendSelection } from "./batchTrendSelection";
import { HplcStatisticsPresetEditor } from "./HplcStatisticsPreset";

const plotModes = {
  yield: "样品产率", condition: "条件转化率", selectivity: "多产物选择性",
  composition: "跨批次产物组成", replicate: "平行实验与指标", area: "峰面积对比",
} as const;
const TransferDialog=lazy(()=>import("../calculator/TransferDialog").then(m=>({default:m.TransferDialog})));
type PlotMode = keyof typeof plotModes;
interface Series { name: string; compound: string }

function plotCategories(
  inputs: { name: string; results: HplcResult[] }[], mode: PlotMode, axis: HplcGroupKey, metric: HplcMetric, series: Series[],
): ChartCategory[] {
  if (mode === "composition") return inputs.flatMap((batch) => {
    const complete = batch.results.flatMap((sample) => {
      const values = series.map((item) => sample.measurements.find((m) => compoundKey(m.compound) === compoundKey(item.compound))?.amountMmol);
      if (values.some((value) => value === undefined || value < 0)) return [];
      const total = values.reduce<number>((sum, value) => sum + value!, 0);
      return total > 0 ? [values.map((value) => value! / total * 100)] : [];
    });
    if (!complete.length) return [];
    return [{ label: batch.name, values: series.map((_, i) => ({
      value: complete.reduce((sum, values) => sum + values[i], 0) / complete.length, n: complete.length,
    })) }];
  });
  if (axis === "sample") return inputs.flatMap((batch, index) => batch.results.map((item) => ({
    label: inputs.length > 1 ? item.sample + " [" + (index + 1) + "]" : item.sample,
    values: series.map((s) => ({ value: metricValue(item, metric, s.compound) })),
  }))).filter((category) => category.values.some(({ value }) => value !== undefined));
  const statistics = series.map((s) => new Map(groupStatistics(inputs, metric, s.compound, axis).map((item) => [item.label, item])));
  const labels = [...new Set(statistics.flatMap((series) => [...series.keys()]))];
  return labels.map((label) => ({ label, values: statistics.map((map) => {
    const stat = map.get(label);
    return { value: stat?.mean, sd: mode === "replicate" ? stat?.sd : undefined, n: stat?.n };
  }) }));
}

export function HplcStatistics({ batch, batches, api, view, picker, saveFile, onTemplate, onQuantitation, onInspectReport, busy, projectID, ...ai }: {
  projectID?: string;
  batch: HplcBatch; batches: HplcBatchSummary[]; api: HplcStatisticsAPI & Partial<Pick<HplcAPI, "export">>;
  view: ResultView; picker: ReactNode;
  saveFile?(work: () => Promise<string | undefined>): Promise<void>;
  onTemplate?(config: HplcConfig): void;
  onQuantitation?(): void;
  onInspectReport?(fileID: string): void;
  busy?: boolean;
} & HplcCurveAIProps) {
  const showTable = view === "table";
  const [transfer,setTransfer]=useState(false);
  const [chosen, setChosen] = useState<string[]>([batch.id]);
  const [cache, setCache] = useState<Record<string, HplcBatch>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [ascending, setAscending] = useState(true);
  const [showExcluded, setShowExcluded] = useState(true);
  const [kind,setKind]=useState<HplcPlotKind>("line");
  const [mode, setMode] = useState<PlotMode>(()=>batch.config.analytes.some(a=>a.role==="product")?"yield":"area");
  const [substrateMode,setSubstrateMode]=useState<SubstrateMetricMode>("both");
  const [measure, setMeasure] = useState<HplcMetric>("yield");
  const [compound, setCompound] = useState("");
  const [groupBy, setGroupBy] = useState<HplcGroupKey>("group");
  const [page, setPage] = useState(0);
  const [chartPage, setChartPage] = useState(0);
  const [settings, setSettings] = useState<HplcStatisticsSettings>();
  const [presetEditor, setPresetEditor] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);
  const [presetError, setPresetError] = useState("");
  const selected = useMemo(() => chosen.flatMap((id) => {
    const current = id === batch.id ? batch : cache[id];
    return current ? [current] : [];
  }), [chosen, batch, cache]);
  const activePreset = selected.length === 1 && settings ? resolveHplcStatisticsPreset(batch, settings) : undefined;
  const statistics = useMemo(() => showTable ? hplcSampleStatistics(selected, activePreset) : undefined, [selected, showTable, activePreset]);
  useEffect(() => {
    let active = true;
    setPresetError("");
    void api.statisticsSettings(batch.id).then((value) => {
      if (active) setSettings(value);
    }).catch((cause: unknown) => {
      if (active) setPresetError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => { active = false; };
  }, [api, batch]);
  useEffect(() => {
    let active = true;
    const ids = chosen.filter((id) => id !== batch.id);
    setLoading(!!ids.length);
    setLoadError("");
    if (ids.length) void Promise.all(ids.map((id) => api.get(id))).then((items) => {
      if (active) setCache(Object.fromEntries(items.map((item) => [item.id, item])));
    }).catch((error: unknown) => { if (active) setLoadError(error instanceof Error ? error.message : String(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [chosen, batch.id, api]);

  async function updatePreset(work: () => Promise<string | null>) {
    if (presetBusy) return;
    setPresetBusy(true);
    setPresetError("");
    try {
      await api.selectStatisticsPreset(batch.id, await work());
      setSettings(await api.statisticsSettings(batch.id));
      setPresetEditor(false);
    } catch (cause) {
      setPresetError(cause instanceof Error ? cause.message : String(cause));
    } finally { setPresetBusy(false); }
  }

  const exportSelection = (ids: string[], kind: HplcExportKind, bytes?: () => Promise<Uint8Array>) => {
    const exportFile = api.export;
    if (saveFile && exportFile) void saveFile(async () => exportFile(ids, kind, await bytes?.()));
    else if(bytes && (kind==="png" || kind==="svg")) {
      void bytes().then(data=>downloadBlob(batch.name+"-分组对比."+kind,
        new Blob([new Uint8Array(data)],{type:kind==="png"?"image/png":"image/svg+xml"})))
        .catch(cause=>setLoadError(cause instanceof Error ? cause.message : "图表导出失败。"));
    }
  };

  const allNames = [...new Map(selected.flatMap((item) => item.config.analytes.map((analyte) => [compoundKey(analyte.name), analyte.name] as const))).values()];
  const products = [...new Map(selected.flatMap((item) => item.config.analytes.filter((analyte) => analyte.role === "product")
    .map((analyte) => [compoundKey(analyte.name), analyte.name] as const))).values()];
  const metric: HplcMetric = mode === "replicate" ? measure : mode === "condition" ? "conversion" : mode === "composition" ? "selectivity" : mode;
  const axis = mode === "composition" ? "batch" : mode === "condition" ? "group" : mode === "replicate" ? groupBy : "sample";
  const hasSingleCompound = !["conversion", "remaining"].includes(metric) && mode !== "composition" && mode !== "selectivity";
  const options = metric === "yield" || metric === "selectivity" ? products : metric === "area" ? [HPLC_TOTAL_PEAKS, ...allNames] : allNames;
  const currentCompound = options.includes(compound) ? compound : options[0] ?? "";
  const labelFor = (value: string) => value === HPLC_TOTAL_PEAKS ? "全部峰面积合计" : value;
  const series: Series[] = mode === "composition" || mode === "selectivity"
    ? products.map((name) => ({ name, compound: name }))
    : hasSingleCompound ? (currentCompound ? [{ name: labelFor(currentCompound), compound: currentCompound }] : [])
      : [{ name: hplcMetricLabels[metric], compound: "" }];
  const groupNames = [...new Set(selected.flatMap((item) => item.analysis.results.map((result) => result.group)))].sort();
  const filtered = useMemo(()=>selected.flatMap((value) => value.analysis.results.filter((sample) => (!group || sample.group === group) &&
    (showExcluded || !sample.excluded) &&
    (sample.sample + " " + sample.group + " " + shortFile(sample.path)).toLowerCase().includes(query.trim().toLowerCase()))
    .map((sample) => ({ batch: value, sample }))).sort((a, b) => a.sample.sample.localeCompare(b.sample.sample, "zh-CN", { numeric: true }) * (ascending ? 1 : -1)),[selected,group,showExcluded,query,ascending]);
  const chart = useMemo(()=>showTable ? undefined : batchTrendSelection(selected,filtered,activePreset),[showTable,selected,filtered,activePreset]);
  const inputs = selected.map((value) => {
    const duplicate = selected.filter((item) => item.name === value.name).length > 1;
    const name = value.name.length > 38 ? value.name.slice(0, 35) + "…" : value.name;
    const title = duplicate ? name + " · " + value.id.slice(0, 6) : name;
    return { name: title, results: filtered.filter(({ batch, sample }) => batch.id === value.id && !sample.excluded)
      .map(({ sample }) => selected.length > 1 && axis === "group" && sample.group !== "未分组"
        ? { ...sample, group: title + " / " + sample.group } : sample) };
  });
  const categories = !showTable && series.length ? plotCategories(inputs, mode, axis, metric, series) : [];
  const samplePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 35) - 1));
  const statsIndex = new Map(statistics?.rows.map((row) => [row.key, row]));
  const matchingRows = filtered.flatMap(({ batch, sample }) =>
    statsIndex.get(batch.id + ":" + sample.id) ?? []);
  const sampleRows=matchingRows.slice(samplePage*35,(samplePage+1)*35);
  const layout=useMemo(()=>statistics ? sampleLayout(statistics,substrateMode):undefined,[statistics,substrateMode]);
  const template = statistics?.template;
  const suggestion = selected.length === 1 && template && onTemplate ? suggestedHplcTemplateConfig(batch, template) : undefined;
  const visibleChartPage = Math.min(chartPage, Math.max(0, Math.ceil(categories.length / 18) - 1));
  const visibleCategories = categories.slice(visibleChartPage * 18, (visibleChartPage + 1) * 18);
  const unit = mode === "composition" ? "产物组成 (%)" : hplcMetricLabels[metric];

  const disabled=!!busy || loading || !!loadError || presetBusy || selected.length!==chosen.length;
  const title=selected.length>1 ? "HPLC 批次对比" : batch.name;
  const transferAllowed=!!projectID&&selected.length===1&&(!batch.projectID||batch.projectID===projectID);
  const source=useMemo(()=>transfer&&transferAllowed
    ?chromatographyTable(batch,filtered.map(item=>item.sample),projectID!)
    :undefined,[transfer,transferAllowed,batch,filtered,projectID]);
  return <section className={"hplc-card hplc-results"+(showTable ? " hplc-worksheet" : "")}>
    <HplcResultBar picker={picker}
      info={[selected.length>1 && selected.length+" 批",filtered.length+" 个样品",activePreset?.name].filter(Boolean).join(" · ")}
      filename={showTable ? title+"-样品统计" : undefined}
      createSheet={statistics && layout && matchingRows.length && !disabled && (selected.length>1 || settings || presetError) ?
        ()=>sampleExportSheet(statistics,layout,matchingRows,selected.length===1?batch.config.reaction.conditionNotes:undefined) : undefined}
      extra={(api.export||transferAllowed)&&<>
        {transferAllowed&&<button type="button" disabled={disabled||!filtered.length} onClick={()=>setTransfer(true)}>在计算器中打开</button>}
        {api.export && (["xlsx","csv","pdf"] as const).map(kind=>
        <button key={kind} type="button" disabled={disabled} onClick={()=>exportSelection(chosen,kind)}>
          {kind==="xlsx"?"完整分析报告 (.xlsx)":kind==="csv"?"导出整批 CSV":"导出整批 PDF"}
        </button>)}</>}/>
    {source&&projectID&&<Suspense fallback={null}><TransferDialog projectID={projectID} table={source}
      close={()=>setTransfer(false)} validate={async(_rows,signal)=>{
        const record=await api.get(batch.id);
        signal.throwIfAborted();
        if(record.id!==batch.id||record.revision!==batch.revision||(record.projectID&&record.projectID!==projectID))
          throw Error("批次或项目已变化，请重新选择。");
      }}/></Suspense>}
    <div className="hplc-display-options">
      {showTable && suggestion && <button type="button" className="button hplc-small" disabled={busy} onClick={()=>onTemplate?.(suggestion)}>采用模板参数</button>}
      {showTable && !suggestion && !statistics?.compounds.length && batch.reports.length>0 && onQuantitation &&
        <button type="button" className="button hplc-small" disabled={busy} onClick={onQuantitation}>设置定量参数</button>}
      {layout?.hasSubstrateToggle && <label className="hplc-layout-choice">底物
        <select aria-label="底物显示指标" value={substrateMode} onChange={event=>setSubstrateMode(event.target.value as SubstrateMetricMode)}>
          <option value="both">剩余量与转化率</option><option value="remaining">剩余量</option><option value="conversion">转化率</option>
        </select>
      </label>}
      <details className="focus-details">
        <summary>筛选与排序{(query || group || !ascending || (showTable && !showExcluded)) && " · 已应用"}</summary>
      <div className="hplc-filters">
        <input type="search" aria-label="搜索统计样品" value={query} placeholder="搜索样品编号或组别"
          onChange={(event) => { setQuery(event.target.value); setPage(0); setChartPage(0); }} />
        <select aria-label="实验组筛选" value={group} onChange={(event) => { setGroup(event.target.value); setPage(0); setChartPage(0); }}>
          <option value="">全部实验组</option>{groupNames.map((group) => <option key={group}>{group}</option>)}
        </select>
        <select aria-label="样品编号排序" value={ascending ? "asc" : "desc"} onChange={(event) => { setAscending(event.target.value === "asc"); setPage(0); setChartPage(0); }}>
          <option value="asc">样品编号升序</option><option value="desc">样品编号降序</option>
        </select>
        {showTable && <label className="hplc-check"><input type="checkbox" checked={showExcluded} onChange={(event) => {
          setShowExcluded(event.target.checked); setPage(0); setChartPage(0);
        }} />显示已排除样品</label>}
      </div>
      </details>
      {batches.length > 1 && <details className="focus-details">
        <summary>比较批次{chosen.length > 1 && " · " + chosen.length}</summary>
        <div className="hplc-batch-list">
          {batches.map((item) => <label key={item.id} className="hplc-check"><input type="checkbox" value={item.id}
            checked={chosen.includes(item.id)} disabled={item.id === batch.id || (chosen.length >= 20 && !chosen.includes(item.id))}
            onChange={(event) => { setChosen((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id)); setChartPage(0); setPage(0); setGroup(""); }} />
            <span>{item.name} · {new Date(item.createdAt).toLocaleString("zh-CN")} · {item.samples} 份</span>
          </label>)}
        </div>
      </details>}
      {statistics && selected.length === 1 && <details className="focus-details">
        <summary>表头设置</summary>
        <div className="hplc-row hplc-header-layout">
          <label className="hplc-layout-choice">表头
            <select aria-label="统计表头预设" value={settings?.selectedPresetId ?? ""}
              disabled={!settings || presetBusy || busy} onChange={(event) => {
                const id = event.target.value;
                void updatePreset(async () => id || null);
              }}>
              <option value="">自动识别</option>
              {settings?.presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
            </select>
          </label>
          {!presetEditor && <button className="button" type="button" disabled={!settings || presetBusy || busy}
            onClick={() => setPresetEditor(true)}>新建表头预设</button>}
        </div>
      </details>}
      </div>
      {loading && <p className="hplc-caption" role="status">正在读取所选批次…</p>}
      {loadError && <p className="hplc-inline-warning" role="alert">{loadError}</p>}
      {statistics && layout && <>
        {presetError && <p className="hplc-inline-warning" role="alert">{presetError}</p>}
        {selected.length === 1 && presetEditor && <HplcStatisticsPresetEditor
          initial={statistics.compounds} compounds={allNames} busy={presetBusy}
          onClose={() => setPresetEditor(false)} onSave={(preset: HplcStatisticsPresetInput) =>
            void updatePreset(async () => (await api.saveStatisticsPreset(preset)).id)} />}
        {sampleRows.length ? <>
          <HplcSampleStatistics
            key={samplePage}
            layout={layout}
            table={statistics}
            rows={sampleRows}
            conditionNotes={selected.length===1?batch.config.reaction.conditionNotes:undefined}
            onInspectReport={selected.length===1?onInspectReport:undefined}
          />
          <p className="hplc-caption">{statistics.compounds.length
            ? "HPLC 为进样浓度。缺少适用峰、校准或反应参数的值显示为 —。"
            : "当前批次的表格显示峰数、积分面积和最大峰。"}</p>
        </> : <p className="hplc-empty">当前范围没有可列出的样品报告。</p>}
        <Pages page={samplePage} total={filtered.length} limit={35} change={setPage} />
      </>}
    {chart && !loadError && !loading && <HplcTrendChart embedded {...ai} defaultKind={kind} onKindChange={setKind}
      key={JSON.stringify([chosen,query,group,showExcluded,ascending,ai.initialCurveSpec])}
      title={title} description={title+" · "+filtered.length+" 个样品"} samples={chart.samples}
      indicators={chart.indicators} curveDataset={chart.dataset} panelLabel="批量统计"
      comparison={<div className="hplc-comparison">
      <div className="hplc-filters hplc-chart-controls">
        <select aria-label="统计图类型" value={mode} onChange={(event) => { setMode(event.target.value as PlotMode); setChartPage(0); }}>
          {Object.entries(plotModes).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {mode === "replicate" && <>
          <select aria-label="统计指标" value={measure} onChange={(event) => { setMeasure(event.target.value as HplcMetric); setChartPage(0); }}>
            {Object.entries(hplcMetricLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <select aria-label="图表分组" value={groupBy} onChange={(event) => { setGroupBy(event.target.value as HplcGroupKey); setChartPage(0); }}>
            <option value="group">按实验组</option><option value="batch">按实验批次</option><option value="sample">按样品</option>
          </select>
        </>}
        {hasSingleCompound && options.length > 0 && <select aria-label="比较化合物" value={currentCompound}
          onChange={(event) => { setCompound(event.target.value); setChartPage(0); }}>
          {options.map((name) => <option key={name} value={name}>{labelFor(name)}</option>)}
        </select>}
      </div>
      {mode === "composition" && <p className="hplc-caption">以各样品实测产物的摩尔分数求批次平均。只计入所有所比较产物都有值的样品。</p>}
      {axis === "group" && <p className="hplc-caption">按显式实验组聚合。可在报告解析逐样分组，或在定量分析登记前缀。</p>}
      {visibleCategories.length ? <>
        <HplcChartFrame title={plotModes[mode]} legend={series.map((item) => item.name)}
          onExport={(kind, data) => exportSelection(selected.map((item) => item.id), kind, data)}>
          <HplcBars categories={visibleCategories} series={series.map((item) => item.name)} title={plotModes[mode]} unit={unit}
            stacked={mode === "composition"} />
        </HplcChartFrame>
        <Pages page={visibleChartPage} total={categories.length} limit={18} change={setChartPage} />
        {axis !== "sample" && <HplcTable label="图表统计值" header={["组", "指标对象", "n", "平均值", "样本标准差"]}
          rows={visibleCategories.flatMap((item) => item.values.map((value, index) => [item.label, series[index].name,
            value.n, num(value.value), num(value.sd)]))} />}
      </> : <p className="hplc-empty">当前筛选暂无可绘制的数值。</p>}
      </div>}
    />}
  </section>;
}

function Pages({ page, total, limit, change }: { page: number; total: number; limit: number; change(page: number): void }) {
  if (total <= limit) return null;
  return <div className="hplc-actions hplc-pagination">
    <button type="button" className="button hplc-small" disabled={!page} onClick={() => change(page - 1)}>上一页</button>
    <span>{page + 1} / {Math.ceil(total / limit)}</span>
    <button type="button" className="button hplc-small" disabled={(page + 1) * limit >= total} onClick={() => change(page + 1)}>下一页</button>
  </div>;
}
