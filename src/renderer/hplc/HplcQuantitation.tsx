import { useState } from "react";
import { compoundKey, type HplcAnalyte, type HplcBatch, type HplcConfig, type HplcReaction } from "../../shared/hplc/types";
import { HplcTable, NumberField, num, stateLabel } from "./HplcParts";

const reactionFields: { key: Exclude<keyof HplcReaction, "conditionNotes">; label: string; min: number }[] = [
  { key: "initialMassMg", label: "初始底物质量 (mg)", min: 0 },
  { key: "initialMmol", label: "初始底物摩尔量 (mmol)", min: 0 },
  { key: "volumeMl", label: "反应液体积 (mL)", min: 0 },
  { key: "dilutionFactor", label: "稀释倍数", min: 1 },
  { key: "sampleVolumeUl", label: "取样体积 (µL)", min: 0 },
  { key: "solventVolumeUl", label: "加稀释溶剂 (µL)", min: 0 },
];

export function HplcQuantitation({ batch, disabled, onSave }: {
  batch: HplcBatch; disabled: boolean; onSave(config: HplcConfig): Promise<HplcBatch | undefined>;
}) {
  const [draft, setDraft] = useState<Omit<HplcConfig, "toleranceMin" | "minCorrelation"> & {
    toleranceMin?: number; minCorrelation?: number;
  }>(batch.config);
  const [query, setQuery] = useState("");
  const [selectedID, setSelectedID] = useState("");
  const [saved, setSaved] = useState(false);
  const results = batch.analysis.results.filter((sample) => (sample.sample + " " + sample.group).toLowerCase().includes(query.trim().toLowerCase()));
  const result = results.find((item) => item.id === selectedID) ?? results[0];
  const report = batch.reports.find((item) => item.id === result?.id);
  const updateAnalyte = (id: string, values: Partial<HplcAnalyte>) => setDraft((previous) => ({
    ...previous, analytes: previous.analytes.map((item) => item.id === id ? { ...item, ...values } : item),
  }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(batch.config);

  function removeAnalyte(id: string) {
    setDraft((previous) => ({
      ...previous, analytes: previous.analytes.filter((item) => item.id !== id),
      reviews: Object.fromEntries(Object.entries(previous.reviews).map(([reportID, review]) => {
        const peakIDs = Object.fromEntries(Object.entries(review.peakIDs ?? {}).filter(([analyteID]) => analyteID !== id));
        return [reportID, { ...review, peakIDs }];
      })),
    }));
  }
  function selectPeak(reportID: string, analyteID: string, peakID: string) {
    setDraft((previous) => {
      const review = previous.reviews[reportID];
      const peakIDs = { ...review?.peakIDs };
      if (peakID) peakIDs[analyteID] = peakID;
      else delete peakIDs[analyteID];
      return { ...previous, reviews: { ...previous.reviews, [reportID]: { ...review, peakIDs } } };
    });
  }

  return <form className="hplc-form" onSubmit={(event) => {
    event.preventDefault();
    const { toleranceMin, minCorrelation } = draft;
    if (toleranceMin === undefined || minCorrelation === undefined) return;
    setSaved(false);
    void onSave({ ...draft, toleranceMin, minCorrelation, reaction: {
      ...draft.reaction, conditionNotes: draft.reaction.conditionNotes?.trim() || undefined,
    } }).then((result) => {
      if (result) { setDraft(result.config); setSaved(true); }
    });
  }}>
    <section className="hplc-card">
      <div className="hplc-section-head"><h2>定量参数</h2>
        <p>可直接填写稀释倍数，或用取样体积与加稀释溶剂体积换算。留空的参数会保留为缺失。</p></div>
      <div className="hplc-fields">
        {reactionFields.map(({ key, label, min }) => <NumberField key={key} label={label} min={min} value={draft.reaction[key]}
          onChange={(value) => setDraft((prev) => ({ ...prev, reaction: { ...prev.reaction, [key]: value } }))} />)}
        <NumberField label="RT 匹配容差 (min)" min={0.00001} max={10} required value={draft.toleranceMin}
          onChange={(value) => setDraft((prev) => ({ ...prev, toleranceMin: value }))} />
        <NumberField label="最低校准相关系数" min={0} max={1} required value={draft.minCorrelation}
          onChange={(value) => setDraft((prev) => ({ ...prev, minCorrelation: value }))} />
      </div>
      <label className="hplc-field hplc-points">实验条件备注
        <textarea rows={2} maxLength={4_000} value={draft.reaction.conditionNotes ?? ""} onChange={(event) => {
          const conditionNotes = event.target.value;
          setDraft((prev) => ({ ...prev, reaction: { ...prev.reaction, conditionNotes } }));
        }} />
      </label>
    </section>
    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>化合物与峰匹配</h2>
        <p>摩尔比按每摩尔底物理论生成的产物摩尔数填写。</p></div>
        <button type="button" className="button" onClick={() => setDraft((previous) => ({
          ...previous, analytes: [...previous.analytes, { id: crypto.randomUUID(), name: "", role: "reference" }],
        }))}>添加化合物</button>
      </div>
      {draft.analytes.length ? <HplcTable label="目标化合物" header={["化合物", "角色", "标准 RT (min)", "分子量 (g/mol)", "产物/底物", "校准版本", "操作"]}
        rows={draft.analytes.map((item, index) => [
          <input aria-label={"化合物 " + (index + 1)} required maxLength={240} value={item.name}
            onChange={(event) => updateAnalyte(item.id, { name: event.target.value, curveID: undefined })} />,
          <select aria-label={item.name + " 角色"} value={item.role}
            onChange={(event) => updateAnalyte(item.id, { role: event.target.value as HplcAnalyte["role"] })}>
            <option value="reference">参照</option><option value="substrate">底物</option><option value="product">产物</option>
          </select>,
          <NumberField label={item.name + " 标准 RT"} min={0} value={item.retentionMin} onChange={(value) => updateAnalyte(item.id, { retentionMin: value })} />,
          <NumberField label={item.name + " 分子量"} min={0} value={item.molecularWeight} onChange={(value) => updateAnalyte(item.id, { molecularWeight: value })} />,
          item.role === "product" && <NumberField label={item.name + " 计量比"} min={0} value={item.productPerSubstrate}
            onChange={(value) => updateAnalyte(item.id, { productPerSubstrate: value })} />,
          <select aria-label={item.name + " 校准版本"} value={item.curveID ?? ""}
            onChange={(event) => updateAnalyte(item.id, { curveID: event.target.value || undefined })}>
            <option value="">自动择取</option>
            {batch.curves.filter((curve) => curve.review !== "pending" && compoundKey(curve.compound) === compoundKey(item.name))
              .map((curve, index) => <option key={curve.id} value={curve.id}>{index + 1} · {curve.review === "embedded" ? "报告内嵌" : "已复核"} · {curve.source}</option>)}
          </select>,
          <button type="button" className="button hplc-small" onClick={() => removeAnalyte(item.id)}>移除</button>,
        ])} /> : <p className="hplc-caption">添加目标化合物，或在标准曲线页面确认校准记录。</p>}
    </section>
    <details className="hplc-card hplc-collapsible">
      <summary>批量分组规则 <span>{draft.groupRules.length}</span></summary>
      <p className="hplc-caption">规则按从上到下的编号前缀匹配。逐样设定的组别优先。</p>
      {draft.groupRules.map((rule, index) => <div className="hplc-actions hplc-rule" key={index}>
        <input aria-label={"编号前缀 " + (index + 1)} placeholder="样品前缀" required maxLength={240} value={rule.prefix}
          onChange={(event) => setDraft((previous) => ({ ...previous, groupRules: previous.groupRules.map((item, i) =>
            i === index ? { ...item, prefix: event.target.value } : item) }))} />
        <input aria-label={"组名 " + (index + 1)} placeholder="实验组名" required maxLength={240} value={rule.group}
          onChange={(event) => setDraft((previous) => ({ ...previous, groupRules: previous.groupRules.map((item, i) =>
            i === index ? { ...item, group: event.target.value } : item) }))} />
        <button type="button" className="button" onClick={() => setDraft((previous) => ({
          ...previous, groupRules: previous.groupRules.filter((_, i) => i !== index),
        }))}>删除</button>
      </div>)}
      <button type="button" className="button" onClick={() => setDraft((previous) => ({
        ...previous, groupRules: [...previous.groupRules, { prefix: "", group: "" }],
      }))}>添加规则</button>
    </details>
    <section className="hplc-card">
      <div className="hplc-row hplc-section-head"><div><h2>结果与人工峰匹配</h2>
        {dirty && <p>参数有改动，保存后重新计算。</p>}</div>
        <button type="submit" className="button primary-button" disabled={disabled || !dirty}>保存并重新计算</button>
      </div>
      {saved && !dirty && <p className="hplc-caption" role="status">定量结果已更新。</p>}
      <div className="hplc-filters">
        <input type="search" aria-label="筛选定量样品" placeholder="搜索样品或实验组" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="选择定量样品" value={result?.id ?? ""} onChange={(e) => setSelectedID(e.target.value)}>
          {!results.length && <option value="">无匹配样品</option>}
          {results.map((item) => <option key={item.id} value={item.id}>{item.sample}{item.excluded ? " · 已排除" : ""}</option>)}
        </select>
      </div>
      {result && report && <>
        <dl className="hplc-meta">
          <div><dt>稀释倍数</dt><dd>{num(result.dilutionFactor)}</dd></div><div><dt>初始底物 (mmol)</dt><dd>{num(result.initialMmol)}</dd></div>
          <div><dt>剩余底物 (mmol)</dt><dd>{num(result.remainingMmol)}</dd></div><div><dt>底物剩余率 (%)</dt><dd>{num(result.remainingPct)}</dd></div>
          <div><dt>转化率 (%)</dt><dd>{num(result.conversionPct)}</dd></div>
        </dl>
        <HplcTable header={["化合物", "状态", "人工指定峰", "报告 mg/mL", "复算 mg/mL", "使用 mg/mL", "质量 mg", "量 mmol", "产率 %", "选择性 %"]}
          label="样品定量结果" rows={result.measurements.map((item) => [
            item.compound, stateLabel[item.state], <select aria-label={item.compound + " 人工指定峰"}
              disabled={!draft.analytes.some((analyte) => analyte.id === item.analyteID)}
              value={draft.reviews[report.id]?.peakIDs?.[item.analyteID] ?? ""}
              onChange={(event) => selectPeak(report.id, item.analyteID, event.target.value)}>
              <option value="">自动{item.retentionMin === undefined ? "" : " · " + num(item.retentionMin) + " min"}</option>
              {report.peaks.map((peak) => <option key={peak.id} value={peak.id}>#{peak.number} · {num(peak.retentionMin)} min {peak.compound ?? ""}</option>)}
            </select>, num(item.reportedMgMl), num(item.calculatedMgMl), num(item.concentrationMgMl),
            num(item.massMg), num(item.amountMmol), num(item.yieldPct), num(item.selectivityPct),
          ])} />
      </>}
    </section>
  </form>;
}
