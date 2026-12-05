import { useState } from "react";
import { ffcaTemplate } from "../../shared/reaction/demo";
import { calibrationInput, quantitationInput, type CalibrationCurve, type Measurement, type Peak, type QuantitationInput } from "../../shared/reaction/schema";
import { decodeText } from "../scientific/archive";
import { integrateChromatogram, parseCalibrationRows, parsePeaks, parseSignal } from "./files";
import { Card, DataTable, Field, formAction, num, percent, readable, str, type PanelProps } from "./ui";
import { ReactionPlot } from "./ReactionPlot";

export function UplcPanel(props: PanelProps) {
  return <><CalibrationPanel {...props} /><SamplePanel {...props} /></>;
}

function CalibrationPanel(props: PanelProps) {
  const { project, busy, apply, perform } = props;
  const [curveId, setCurveId] = useState("");
  const [seed, setSeed] = useState<CalibrationCurve>();
  const [method, setMethod] = useState<"external" | "internal">(ffcaTemplate.method);
  const [formOpen, setFormOpen] = useState(!project.curves.length);
  const [curveName, setCurveName] = useState(ffcaTemplate.name);
  const [residualsOpen, setResidualsOpen] = useState(false);
  const curve = project.curves.find((curve) => curve.id === curveId) ?? project.curves.at(-1);
  return <>
    <Card title="拟合标准曲线" actions={curve && <button className="button secondary-button" type="button" disabled={busy}
      aria-expanded={formOpen} onClick={() => { setSeed(undefined); setCurveName(ffcaTemplate.name); setMethod(ffcaTemplate.method); setFormOpen(!formOpen); }}>
      {formOpen ? "收起校准表" : "新增标准曲线"}
    </button>}
      hint={formOpen ? "输入至少三个不同浓度的校准点。内标法拟合浓度比与面积比，样品与标准必须使用一致的响应单位。" : undefined}>
      {formOpen && <form key={seed?.id ?? "ffca-template"} onSubmit={formAction(perform, async (data) => {
        const input = calibrationInput.parse({
          name: str(data, "name"), analyte: str(data, "analyte"), method,
          internalStandard: method === "internal" ? str(data, "internalStandard") : undefined,
          retentionMin: num(data, "retentionMin"), internalRetentionMin: method === "internal" ? num(data, "internalRetentionMin") : undefined,
          toleranceMin: num(data, "toleranceMin"), source: str(data, "source"),
          points: parseCalibrationRows(str(data, "points"), method === "internal"),
        });
        const next = await apply({ type: "calibration", input });
        setCurveId(next.curves.at(-1)!.id);
        setFormOpen(false);
      })}>
        <fieldset className="rx-fields" disabled={busy}>
          <Field label="曲线名称"><input name="name" required value={curveName} onChange={(event) => setCurveName(event.target.value)} /></Field>
          <Field label="待测物"><input name="analyte" required defaultValue={seed?.analyte ?? ffcaTemplate.analyte} /></Field>
          <Field label="校准方法"><select value={method} onChange={(event) => {
            const next = event.target.value as typeof method;
            if (!seed && [ffcaTemplate.name, "FFCA · 外标"].includes(curveName))
              setCurveName(next === "internal" ? ffcaTemplate.name : "FFCA · 外标");
            setMethod(next);
          }}>
            <option value="internal">内标法</option><option value="external">外标法</option>
          </select></Field>
          {method === "internal" && <Field label="内标名称"><input name="internalStandard" required defaultValue={seed?.internalStandard ?? ffcaTemplate.internalStandard} /></Field>}
          <Field label="待测物保留时间（min）"><input type="number" step="any" min={0} name="retentionMin" defaultValue={seed?.retentionMin} /></Field>
          {method === "internal" && <Field label="内标保留时间（min）"><input type="number" step="any" min={0} name="internalRetentionMin" defaultValue={seed?.internalRetentionMin} /></Field>}
          <Field label="保留时间容差（min）"><input type="number" step="any" min={0} name="toleranceMin" required defaultValue={seed?.toleranceMin ?? ffcaTemplate.toleranceMin} /></Field>
          <Field label="标准品来源或数据文件"><input name="source" required defaultValue={seed?.source} /></Field>
          <Field label={method === "internal" ? "标准点 · 浓度 mmol/L, 面积, 内标浓度 mmol/L, 内标面积" : "标准点 · 浓度 mmol/L, 面积"} wide>
            <textarea name="points" rows={4} required
              placeholder={method === "internal" ? "concentrationMm,area,internalConcentrationMm,internalArea" : "concentrationMm,area"}
              defaultValue={seed?.points.map((p) => [p.concentrationMm, p.area, ...(seed.method === "internal" ? [p.internalConcentrationMm, p.internalArea] : [])].join(",")).join("\n")} />
          </Field>
          <div className="rx-wide rx-actions"><button className="button primary-button" type="submit">拟合并保存曲线</button></div>
        </fieldset>
      </form>}
    </Card>
    {curve && <Card title="标准曲线与残差"
      actions={<button className="button secondary-button" disabled={busy} type="button" onClick={() => {
        setSeed(curve); setCurveName(curve.name); setMethod(curve.method); setFormOpen(true);
      }}>以此曲线建立新版本</button>}>
      <Field label="查看曲线"><select value={curve.id} onChange={(event) => setCurveId(event.target.value)}>
        {project.curves.map((item, index) => <option value={item.id} key={item.id}>{item.name} · #{index + 1}</option>)}
      </select></Field>
      <p className="rx-hint">{curve.source} · 斜率 {readable(curve.slope)} · 截距 {readable(curve.intercept)} · R² {readable(curve.r2)}</p>
      <div className="rx-actions">
        <button type="button" className="button secondary-button" aria-pressed={!residualsOpen} onClick={() => setResidualsOpen(false)}>标准点与拟合</button>
        <button type="button" className="button secondary-button" aria-pressed={residualsOpen} onClick={() => setResidualsOpen(true)}>残差</button>
      </div>
      {residualsOpen ? <ReactionPlot controls={props} name="校准残差" plot={{
          title: "校准残差", xLabel: curve.method === "internal" ? "浓度比" : "浓度 (mmol/L)", yLabel: "观测 − 拟合", kind: "scatter",
          series: [{ name: "残差", points: curve.residuals.map((point) => ({ x: point.x, y: point.residual })) }],
        }} /> : <ReactionPlot controls={props} name="标准曲线" plot={{
          title: curve.name, xLabel: curve.method === "internal" ? "浓度比" : "浓度 (mmol/L)",
          yLabel: curve.method === "internal" ? "面积比" : "峰面积", kind: "scatter",
          series: [{ name: "标准点", kind: "scatter", points: curve.residuals }, { name: "线性拟合", kind: "line",
            points: curve.xRange.map((x) => ({ x, y: curve.slope * x + curve.intercept })) }],
        }} />}
    </Card>}
  </>;
}

function SamplePanel(props: PanelProps) {
  const { project, busy, apply, perform } = props;
  const [sourceKind, setSourceKind] = useState<QuantitationInput["raw"]["kind"]>("manual");
  const [areaText, setAreaText] = useState("");
  const [fileName, setFileName] = useState("");
  const [settings, setSettings] = useState({ minHeight: 0, minProminence: 0, minDistanceMin: 0.05 });
  const [preview, setPreview] = useState<{ peaks: Peak[]; points?: { x: number; y: number }[] }>();
  const [byproductRows, setByproductRows] = useState(0);
  const [lastResult, setLastResult] = useState("");
  const available = project.batches.flatMap((batch) => batch.conditions
    .filter((condition) => batch.records.some((record) => record.conditionId === condition.id))
    .map((condition) => ({ condition, batch })));
  const result = project.results.find((item) => item.id === lastResult) ?? project.results.at(-1);

  function analyze(text: string) {
    if (sourceKind === "chromatogram") {
      if (!(settings.minDistanceMin > 0)) throw new Error("最小峰距必须大于 0。");
      const points = parseSignal(text);
      const peaks = integrateChromatogram(points, settings);
      if (!peaks.length) throw new Error("未识别到峰。请核对信号与寻峰设置。");
      return { peaks, points };
    }
    return { peaks: parsePeaks(text), points: undefined };
  }

  function upload(file: File) {
    perform(async () => {
      if (file.size > 2_000_000 || !/\.(csv|txt|tsv)$/i.test(file.name)) throw new Error("请选择 2 MB 以内的 CSV、TXT 或 TSV 文本。");
      setAreaText(decodeText(new Uint8Array(await file.arrayBuffer())));
      setFileName(file.name);
      setPreview(undefined);
      if (sourceKind === "manual") setSourceKind("peakTable");
    });
  }

  return <Card title="样品峰与定量" hint="导入通用峰面积表或时间–信号色谱。保留时间窗口内须唯一匹配，也可明确填写峰号。">
    <form onSubmit={formAction(perform, async (data) => {
      const analysed = analyze(areaText);
      setPreview(analysed);
      const measured = num(data, "remaining");
      const input = quantitationInput.parse({
        conditionId: str(data, "conditionId"),
        raw: { kind: sourceKind, name: str(data, "sourceName") || fileName || "手动录入", text: areaText,
          integration: sourceKind === "chromatogram" ? settings : undefined },
        peaks: analysed.peaks,
        product: measurement(data, "product"),
        substrate: measurement(data, "substrate"),
        byproducts: Array.from({ length: byproductRows }, (_, i) => measurement(data, "byproduct" + i))
          .filter((item): item is Measurement => !!item),
        initialSubstrateMmol: num(data, "initial"), reactionVolumeMl: num(data, "volume"), dilutionFactor: num(data, "dilution"),
        productPerSubstrate: num(data, "stoichiometry"), samplePreparation: str(data, "preparation"),
        measuredSubstrate: measured === undefined ? undefined : { mmol: measured, evidence: str(data, "remainingEvidence") },
      });
      const next = await apply({ type: "quantify", input });
      setLastResult(next.results.at(-1)!.id);
    })}>
      <fieldset className="rx-fields" disabled={busy}>
        <Field label="关联实验">
          <select name="conditionId" required defaultValue="">
            <option value="" disabled>选择已登记执行的实验</option>
            {available.map(({ condition, batch }) => <option value={condition.id} key={condition.id}>
              {condition.number} · {batch.request.name} · {batch.request.mode === "manual" ? "人工" : "模拟"}
            </option>)}
          </select>
        </Field>
        <Field label="数据类型"><select value={sourceKind} onChange={(event) => {
          setSourceKind(event.target.value as typeof sourceKind); setPreview(undefined);
        }}>
          <option value="manual">手工录入峰面积</option>
          <option value="peakTable">通用峰面积表</option>
          <option value="chromatogram">时间–信号色谱</option>
        </select></Field>
        <Field label="原始数据名称"><input name="sourceName" placeholder={fileName || "如样品导出编号"} /></Field>
        <Field label="选择 CSV / TXT / TSV"><input type="file" aria-label="导入 UPLC 数据" accept=".csv,.txt,.tsv" onChange={(event) => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) upload(file);
        }} /></Field>
        <Field label={sourceKind === "chromatogram" ? "色谱 · timeMin, signal" : "峰面积表 · retentionMin, area, height（可选）"} wide>
          <textarea rows={4} value={areaText} required onChange={(event) => { setAreaText(event.target.value); setPreview(undefined); }} />
        </Field>
        {sourceKind === "chromatogram" && ([
          ["minHeight", "最小峰高"], ["minProminence", "最小突出度"], ["minDistanceMin", "最小峰距（min）"],
        ] as const).map(([key, label]) => <Field key={key} label={label}>
          <input type="number" step="any" min={0} value={settings[key]} onChange={(event) => {
            setSettings({ ...settings, [key]: Number(event.target.value) }); setPreview(undefined);
          }} />
        </Field>)}
        <div className="rx-wide rx-actions"><button type="button" className="button secondary-button" disabled={!areaText.trim()}
          onClick={() => perform(() => setPreview(analyze(areaText)))}>预览峰与积分</button></div>
        {preview && <div className="rx-wide">
          <DataTable headers={["峰号", "保留时间 min", "面积", "峰高", "积分窗口 min"]}>
            {preview.peaks.map((peak, i) => <tr key={i}><td>{i + 1}</td><td>{readable(peak.retentionMin)}</td><td>{readable(peak.area)}</td>
              <td>{readable(peak.height)}</td><td>{peak.integrationMin?.map(readable).join("–") ?? "—"}</td></tr>)}
          </DataTable>
          {!!preview.points && <ReactionPlot controls={props} name="UPLC 色谱" peaks={preview.peaks.map((p) => ({ x: p.retentionMin, y: p.height ?? 0 }))}
            plot={{ title: fileName || "UPLC 色谱", xLabel: "保留时间 (min)", yLabel: "信号", kind: "line", series: [{ name: "色谱", points: preview.points }] }} />}
        </div>}
        <MeasurementFields curves={project.curves} prefix="product" label="目标产物" required />
        <MeasurementFields curves={project.curves} prefix="substrate" label="剩余底物" />
        {Array.from({ length: byproductRows }, (_, i) => <MeasurementFields key={i} curves={project.curves} prefix={"byproduct" + i} label={"副产物 " + (i + 1)} />)}
        <div className="rx-wide rx-actions">
          <button className="button secondary-button" type="button" disabled={byproductRows === 12} onClick={() => setByproductRows(byproductRows + 1)}>添加副产物</button>
          {byproductRows > 0 && <button className="button secondary-button" type="button" onClick={() => setByproductRows(byproductRows - 1)}>移除最后一项</button>}
        </div>
        <Field label="初始底物（mmol）"><input name="initial" type="number" min={0} step="any" /></Field>
        <Field label="反应总体积（mL）"><input name="volume" type="number" min={0} step="any" /></Field>
        <Field label="稀释倍数"><input name="dilution" type="number" min={1} step="any" defaultValue={1} required /></Field>
        <Field label="每 mol 底物对应目标产物 mol"><input name="stoichiometry" type="number" min={0} step="any" defaultValue={1} required /></Field>
        <Field label="独立测得剩余底物（mmol）"><input name="remaining" type="number" min={0} step="any" /></Field>
        <Field label="独立测定证据"><input name="remainingEvidence" placeholder="原始表编号或来源" /></Field>
        <Field label="样品制备、投料与稀释来源" wide><textarea name="preparation" rows={2} /></Field>
        <div className="rx-wide rx-actions"><button className="button primary-button" type="submit" disabled={!available.length || !project.curves.length}>计算并保存结果</button>
          {(!available.length || !project.curves.length) && <span className="rx-hint">需已有实验执行记录和标准曲线。</span>}
        </div>
      </fieldset>
    </form>
    {result && <div className="rx-metrics" aria-label="最近定量结果">
      <div><span>{result.product.analyte} 浓度 mmol/L</span><strong>{readable(result.product.reactionConcentrationMm)}</strong></div>
      <div><span>含量 mmol</span><strong>{readable(result.product.amountMmol)}</strong></div>
      <div><span>产率</span><strong>{percent(result.yieldPct)}</strong></div><div><span>转化率</span><strong>{percent(result.conversionPct)}</strong></div>
      <div><span>目标选择性</span><strong>{percent(result.selectivityPct)}</strong></div>
    </div>}
    {!!result?.flags.length && <p className="rx-warning">{result.flags.join(" · ")}</p>}
  </Card>;
}

function measurement(data: FormData, prefix: string): Measurement | undefined {
  const curveId = str(data, prefix + "Curve");
  if (!curveId) return undefined;
  const peak = num(data, prefix + "Peak"), internal = num(data, prefix + "InternalPeak");
  return { curveId, peakIndex: peak === undefined ? undefined : peak - 1,
    internalPeakIndex: internal === undefined ? undefined : internal - 1, internalConcentrationMm: num(data, prefix + "InternalMm") };
}

function MeasurementFields({ curves, prefix, label, required = false }: {
  curves: CalibrationCurve[]; prefix: string; label: string; required?: boolean;
}) {
  const [id, setId] = useState("");
  const curve = curves.find((item) => item.id === id);
  return <div className="rx-wide rx-fields">
    <Field label={label + "曲线"}><select name={prefix + "Curve"} required={required} value={id} onChange={(event) => setId(event.target.value)}>
      <option value="">{required ? "选择标准曲线" : "未测定"}</option>
      {curves.map((item, index) => <option key={item.id} value={item.id}>{item.name} · #{index + 1}</option>)}
    </select></Field>
    {curve && <Field label={label + "峰号（可选）"}><input name={prefix + "Peak"} type="number" min={1} max={1_000} /></Field>}
    {curve?.method === "internal" && <>
      <Field label={label + "内标峰号（可选）"}><input name={prefix + "InternalPeak"} type="number" min={1} max={1_000} /></Field>
      <Field label={label + "进样内标浓度（mmol/L）"}><input name={prefix + "InternalMm"} type="number" min={0} step="any" required /></Field>
    </>}
  </div>;
}
