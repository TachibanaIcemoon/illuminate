import { useEffect, useMemo, useState } from "react";
import { atomCategory, atomInFrame, atomViewColor, parseTypeMapping, type MoleculeDisplaySettings } from "./moleculeView";
import { lengthUnitLabel, type MoleculeDataset } from "./types";

interface Props {
  dataset: MoleculeDataset;
  frameIndex: number;
  display: MoleculeDisplaySettings;
  selectedSerials: readonly number[];
  onChange(patch: Partial<MoleculeDisplaySettings>): void;
}
export function MoleculeDisplayControls({ dataset, frameIndex, display, selectedSerials, onChange }: Props) {
  const [mappingDraft, setMappingDraft] = useState(display.typeMapping);
  const [mappingError, setMappingError] = useState("");
  useEffect(() => { setMappingDraft(display.typeMapping); setMappingError(""); }, [display.typeMapping]);
  const categories = useMemo(() => {
    const result = new Map<string, string>();
    dataset.atoms.forEach((_, index) => {
      const atom = atomInFrame(dataset, index, frameIndex);
      result.set(atomCategory(atom, display.coloring), atomViewColor(atom, display));
    });
    return [...result].sort(([a], [b]) => a.localeCompare(b, "zh-CN", { numeric: true }));
  }, [dataset, frameIndex, display]);
  const types = useMemo(() => [...new Set(dataset.atoms.map((atom, index) => dataset.frames[frameIndex]?.atomTypes?.[index] ?? atom.atomType).filter((type): type is string => !!type))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [dataset, frameIndex]);
  return <div className="molecule-display-controls">
    <details open><summary>显示</summary>
      <label>样式<select value={display.style} onChange={event => onChange({ style: event.currentTarget.value as MoleculeDisplaySettings["style"] })}>
        <option value="ball-and-stick">球棍</option><option value="space-filling">空间填充</option><option value="sticks">棍状</option><option value="backbone">Cα 骨架</option>
      </select></label>
      <label>着色<select value={display.coloring} onChange={event => onChange({ coloring: event.currentTarget.value as MoleculeDisplaySettings["coloring"] })}>
        <option value="element">元素</option><option value="type">原子类型</option><option value="chain">链</option><option value="residue">残基</option>
      </select></label>
      <label>背景<span className="molecule-color-field"><input type="color" aria-label="三维背景色" value={display.background || "#f7f9fc"} onChange={event => onChange({ background: event.currentTarget.value })} /><button type="button" onClick={() => onChange({ background: "" })}>跟随主题</button></span></label>
      <label>选中原子颜色<input type="color" value={display.atomColor} onChange={event => onChange({ atomColor: event.currentTarget.value })} /></label>
      <div className="molecule-control-actions"><button type="button" disabled={!selectedSerials.length} onClick={() => onChange({ customColors: { ...display.customColors, ...Object.fromEntries(selectedSerials.map(serial => [String(serial), display.atomColor])) } })}>应用到选中</button><button type="button" onClick={() => onChange({ customColors: {} })}>清除自定义色</button></div>
      <label className="molecule-check"><input type="checkbox" checked={display.inferBonds} onChange={event => onChange({ inferBonds: event.currentTarget.checked })} />按距离推断键</label>
      <label>成键比例<span className="molecule-slider"><input aria-label="成键比例" type="range" min="0.4" max="2" step="0.05" value={display.bondScale} onChange={event => onChange({ bondScale: Number(event.currentTarget.value) })} /><output>{display.bondScale.toFixed(2)}</output></span></label>
      <label>未知类型截断<span className="molecule-slider"><input aria-label="未知类型截断" type="range" min="0.5" max="5" step="0.05" value={display.fallbackCutoff} onChange={event => onChange({ fallbackCutoff: Number(event.currentTarget.value) })} /><output>{display.fallbackCutoff.toFixed(2)}</output></span></label>
      <label>键粗细<span className="molecule-slider"><input aria-label="键粗细" type="range" min="0.02" max="0.2" step="0.005" value={display.bondRadius} onChange={event => onChange({ bondRadius: Number(event.currentTarget.value) })} /><output>{display.bondRadius.toFixed(3)}</output></span></label>
      <p className="molecule-control-note">长度：{lengthUnitLabel(dataset)}</p>
    </details>
    <details open><summary>晶胞与周期图像</summary>
      <label className="molecule-check"><input type="checkbox" disabled={!dataset.frames[frameIndex]?.cell} checked={display.showCell} onChange={event => onChange({ showCell: event.currentTarget.checked })} />显示晶胞</label>
      <label className="molecule-check"><input type="checkbox" disabled={!dataset.frames[frameIndex]?.cell} checked={display.wrap} onChange={event => onChange({ wrap: event.currentTarget.checked })} />折返到晶胞</label>
      {!dataset.frames[frameIndex]?.cell && <p className="molecule-control-note">当前文件没有晶胞信息。</p>}
      <label className="molecule-check"><input type="checkbox" checked={display.selfImage} onChange={event => onChange({ selfImage: event.currentTarget.checked })} />显示中心晶胞原子</label>
      <div className="molecule-periodic-directions">{["+X", "−X", "+Y", "−Y", "+Z", "−Z"].map((label, index) => <label className="molecule-check" key={label}><input type="checkbox" disabled={!dataset.frames[frameIndex]?.cell || dataset.frames[frameIndex].cell?.periodic?.[Math.floor(index / 2)] === false} checked={display.imageDirections[index] && dataset.frames[frameIndex].cell?.periodic?.[Math.floor(index / 2)] !== false} onChange={event => { const checked = event.currentTarget.checked; onChange({ imageDirections: display.imageDirections.map((value, axis) => axis === index ? checked : value) }); }} />{label}</label>)}</div>
      <label>镜像层数<input type="number" min="1" max="10" value={display.imageCount} onChange={event => onChange({ imageCount: Math.max(1, Math.min(10, Number(event.currentTarget.value) || 1)) })} /></label>
      {display.imageDirections.some(Boolean) && <p className="molecule-control-note">优先显示最近的周期图像，额外原子总数上限 12,000。</p>}
    </details>
    {types.length > 0 && <details><summary>元素映射（类型 → 元素）</summary>
      <p className="molecule-control-note">类型编号不代表元素。质量仅供核对，映射应用后参与着色与分析。</p>
      <div className="molecule-type-list">{types.map(type => <div key={type}><span>类型 {type}</span><span>{dataset.typeMasses?.[type] !== undefined ? `质量 ${dataset.typeMasses[type]}` : ""}</span></div>)}</div>
      <label className="molecule-mapping-input">映射<input value={mappingDraft} placeholder="1=H,2=C,3=O,4=Pd" onChange={event => setMappingDraft(event.currentTarget.value)} /></label>
      <button type="button" onClick={() => { try { parseTypeMapping(mappingDraft); setMappingError(""); onChange({ typeMapping: mappingDraft }); } catch (error) { setMappingError(error instanceof Error ? error.message : String(error)); } }}>应用映射</button>
      {mappingError && <p role="alert" className="molecule-control-error">{mappingError}</p>}
    </details>}
    <details><summary>分类颜色</summary><div className="molecule-category-list">{categories.map(([name, color]) => <label key={name}><span title={name}>{name}</span><input type="color" value={color} aria-label={`${name}颜色`} onChange={event => onChange({ categoryColors: { ...display.categoryColors, [name]: event.currentTarget.value } })} /></label>)}</div><button type="button" onClick={() => onChange({ categoryColors: {} })}>恢复分类颜色</button></details>
    <details open><summary>原子追踪</summary>
      <label className="molecule-check"><input type="checkbox" checked={display.tracking} onChange={event => onChange({ tracking: event.currentTarget.checked })} />追踪模式</label>
      <label className="molecule-check"><input type="checkbox" checked={display.followTracked} onChange={event => onChange({ followTracked: event.currentTarget.checked })} />相机跟随追踪原子</label>
      <p className="molecule-control-note">开启后点选原子以追踪，最多 8 个。</p>
      <div className="molecule-control-actions">{display.trackedSerials.map(serial => <button key={serial} type="button" title="移除追踪" onClick={() => onChange({ trackedSerials: display.trackedSerials.filter(value => value !== serial) })}>#{serial} ×</button>)}</div>
      {display.trackedSerials.length > 0 && <button type="button" onClick={() => onChange({ trackedSerials: [] })}>清除追踪</button>}
    </details>
  </div>;
}
