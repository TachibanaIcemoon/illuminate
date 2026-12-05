import { useState } from "react";
import {
  hplcStatisticsMetrics, type HplcStatisticColumn, type HplcStatisticGroup,
  type HplcStatisticMetric, type HplcStatisticsPresetInput,
} from "../../shared/hplc/statistics-layout";

const metrics = Object.entries(hplcStatisticsMetrics) as [HplcStatisticMetric, { label: string }][];
const emptyGroup = (): HplcStatisticGroup => ({ compound: "", title: "", columns: [{ metric: "concentration" }] });

export function HplcStatisticsPresetEditor({ initial, compounds, busy, onSave, onClose }: {
  initial: readonly HplcStatisticGroup[];
  compounds: readonly string[];
  busy: boolean;
  onSave(preset: HplcStatisticsPresetInput): void;
  onClose(): void;
}) {
  const [name, setName] = useState("");
  const [autoMatch, setAutoMatch] = useState(false);
  const [groups, setGroups] = useState<HplcStatisticGroup[]>(() => initial.length ? initial.slice() : [emptyGroup()]);
  const update = (index: number, change: Partial<HplcStatisticGroup>) =>
    setGroups((current) => current.map((group, i) => i === index ? { ...group, ...change } : group));
  const updateColumn = (group: number, column: number, value: Partial<HplcStatisticColumn>) =>
    update(group, { columns: groups[group].columns.map((entry, i) => i === column ? { ...entry, ...value } : entry) });

  return <form className="hplc-preset-editor" aria-label="新建表头预设" onSubmit={(event) => {
    event.preventDefault();
    if (busy) return;
    onSave({ name: name.trim(), autoMatch, groups: groups.map((group) => ({
      compound: group.compound.trim(),
      title: group.title.trim() || group.compound.trim(),
      columns: group.columns.map(({ metric, label }) => ({ metric, label: label?.trim() || undefined })),
    })) });
  }}>
    <div className="hplc-row">
      <label className="hplc-field">体系名称<input aria-label="体系名称" value={name} required maxLength={120}
        placeholder="例如 酮还原反应" onChange={(event) => setName(event.target.value)} /></label>
      <label className="hplc-check"><input type="checkbox" checked={autoMatch}
        onChange={(event) => setAutoMatch(event.target.checked)} />化合物完全匹配时自动应用</label>
    </div>
    <datalist id="hplc-preset-compounds">{compounds.map((name) => <option key={name} value={name} />)}</datalist>
    <div className="hplc-preset-groups">
      {groups.map((group, index) => {
        const unused = metrics.find(([metric]) => group.columns.every((column) => column.metric !== metric));
        return <fieldset key={index} className="hplc-preset-group">
          <legend>分组 {index + 1}</legend>
          <div className="hplc-preset-row">
            <label className="hplc-field">报告中的化合物<input aria-label={`第 ${index + 1} 组化合物`}
              list="hplc-preset-compounds" value={group.compound} required maxLength={120}
              onChange={(event) => update(index, { compound: event.target.value })} /></label>
            <label className="hplc-field">分组标题<input aria-label={`第 ${index + 1} 组分组标题`}
              value={group.title} placeholder={group.compound || "化合物名称"} maxLength={120}
              onChange={(event) => update(index, { title: event.target.value })} /></label>
            <button className="button hplc-small" type="button" disabled={groups.length === 1}
              onClick={() => setGroups((current) => current.filter((_, i) => i !== index))}>移除分组</button>
          </div>
          {group.columns.map((column, columnIndex) => <div className="hplc-preset-row hplc-preset-column" key={columnIndex}>
            <label className="hplc-field">指标<select aria-label={`第 ${index + 1} 组第 ${columnIndex + 1} 列指标`}
              value={column.metric} onChange={(event) => updateColumn(index, columnIndex,
                { metric: event.target.value as HplcStatisticMetric })}>
              {metrics.map(([metric, item]) => <option key={metric} value={metric} disabled={metric !== column.metric &&
                group.columns.some((entry) => entry.metric === metric)}>{item.label}</option>)}
            </select></label>
            <label className="hplc-field">列名<input aria-label={`第 ${index + 1} 组第 ${columnIndex + 1} 列列名`}
              value={column.label ?? ""} placeholder={hplcStatisticsMetrics[column.metric].label} maxLength={120}
              onChange={(event) => updateColumn(index, columnIndex, { label: event.target.value })} /></label>
            <button className="button hplc-small" type="button" disabled={group.columns.length === 1}
              onClick={() => update(index, { columns: group.columns.filter((_, i) => i !== columnIndex) })}>移除列</button>
          </div>)}
          <button type="button" className="button hplc-small" disabled={!unused}
            onClick={() => { if (unused) update(index, { columns: [...group.columns, { metric: unused[0] }] }); }}>添加指标列</button>
        </fieldset>;
      })}
    </div>
    <div className="hplc-row">
      <button type="button" className="button" disabled={groups.length >= 40}
        onClick={() => setGroups((current) => [...current, emptyGroup()])}>添加化合物分组</button>
      <div className="hplc-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="button primary-button" disabled={busy}>保存并应用</button>
      </div>
    </div>
  </form>;
}
