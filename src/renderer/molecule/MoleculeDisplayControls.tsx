import { useEffect, useMemo, useState } from "react";
import {
  atomCategory,
  atomInFrame,
  atomViewColor,
  defaultMoleculeDisplay,
  MAX_VISIBLE_ATOMS,
  editTypeMapping,
  type AtomLabel,
  type MoleculeDisplaySettings,
} from "./moleculeView";
import { cutoffChoices, pairKey, speciesLabel } from "./bonds";
import { atomInventory, checkedSerials, parseSerials, repeatCounts, type SceneFrame } from "./trajectoryView";
import { lengthUnitLabel, type MoleculeDataset, type Vector3Tuple } from "./types";

export const displayTabs = {
  track: "追踪",
  labels: "标注",
  appearance: "外观",
  bonds: "成键",
  period: "周期",
  analysis: "分析",
  assistant: "助手",
  files: "导出",
} as const;
export type DisplayTab = keyof typeof displayTabs;

interface Props {
  tab: DisplayTab;
  dataset: MoleculeDataset;
  frameIndex: number;
  display: MoleculeDisplaySettings;
  geometry: SceneFrame;
  selectedSerials: readonly number[];
  onChange(patch: Partial<MoleculeDisplaySettings>): void;
  onSelect(serials: number[]): void;
  onCenter(serial: number): void;
  onTab(tab: DisplayTab): void;
  onTracksCSV(): void;
  onFrame(frameIndex: number): void;
}

function Numeric({
  label,
  value,
  min,
  max,
  step,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  change(value: number): void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const invalid = !draft || !Number.isFinite(Number(draft)) || Number(draft) < min || Number(draft) > max;
  return (
    <div className="traj-number">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label + "滑块"}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => change(Number(event.target.value))}
      />
      <input
        type="number"
        aria-label={label}
        step="any"
        value={draft}
        min={min}
        max={max}
        aria-invalid={invalid}
        onChange={(event) => {
          const raw = event.currentTarget.value,
            num = Number(raw);
          setDraft(raw);
          if (raw && Number.isFinite(num) && num >= min && num <= max) change(num);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        onBlur={() => setDraft(String(value))}
      />
    </div>
  );
}

function TrackCurve({
  dataset,
  serial,
  frameIndex,
  onFrame,
}: Pick<Props, "dataset" | "frameIndex" | "onFrame"> & { serial: number }) {
  const [axis, setAxis] = useState(2);
  const series = useMemo(() => {
    const index = dataset.atoms.findIndex((a) => a.serial === serial);
    if (index < 0) return;
    const ys = dataset.frames.map((f) => f.positions[index][axis]);
    const lo = Math.min(...ys),
      hi = Math.max(...ys);
    const pts = ys.map((value, i) => [
      (i * 250) / (ys.length - 1),
      hi === lo ? 31 : 56 - ((value - lo) * 50) / (hi - lo),
    ]);
    return { ys, pts, d: pts.map(([x, y], i) => (i ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2)).join(" ") };
  }, [dataset, serial, axis]);
  if (!series || series.ys.length < 2) return null;
  const [x, y] = series.pts[frameIndex];
  return (
    <div className="traj-curve">
      <div>
        <b>
          #{serial} · {"XYZ"[axis]} {series.ys[frameIndex].toFixed(3)}
        </b>
        <span>
          {[0, 1, 2].map((i) => (
            <button key={i} aria-pressed={i === axis} onClick={() => setAxis(i)}>
              {"XYZ"[i]}
            </button>
          ))}
        </span>
      </div>
      <svg
        viewBox="0 0 250 62"
        preserveAspectRatio="none"
        role="img"
        aria-label={"原子 " + serial + " 的坐标随帧变化"}
        onPointerDown={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onFrame(Math.round(((e.clientX - rect.left) / rect.width) * (series.ys.length - 1)));
        }}
      >
        <path d={series.d} fill="none" stroke="currentColor" strokeWidth="1.25" />
        <line x1={x} x2={x} y1="0" y2="62" stroke="currentColor" opacity=".5" />
        <circle cx={x} cy={y} r="3" fill="currentColor" />
      </svg>
      <div>
        <small>第 1 帧</small>
        <small>点曲线跳帧</small>
        <small>{series.ys.length} 帧</small>
      </div>
    </div>
  );
}

function Tracking({
  dataset,
  frameIndex,
  display,
  selectedSerials: selection,
  onChange,
  onSelect,
  onCenter,
  onTracksCSV,
  onFrame,
}: Props) {
  const [draft, setDraft] = useState(""),
    [error, setError] = useState("");
  const tracked = display.trackedSerials;
  const frame = dataset.frames[frameIndex];
  function choose(track: boolean) {
    try {
      const ids = draft.trim() ? parseSerials(dataset, draft) : [...selection];
      if (!ids.length) throw Error("请点选原子或输入 ID。");
      if (track) onChange({ trackedSerials: checkedSerials(dataset, [...tracked, ...ids]), showTrails: true });
      onSelect(ids);
      onCenter(ids[0]);
      setDraft("");
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <p className="traj-note">点选原子读取坐标，按住 Ctrl 多选。用文件中的 ID 跨帧跟踪。</p>
      <div className="traj-input-row">
        <input
          aria-label="原子 ID"
          placeholder="ID，例如 12, 17–19"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") choose(false);
          }}
        />
        <button onClick={() => choose(false)}>定位</button>
      </div>
      <div className="traj-row">
        <button className="traj-cta" onClick={() => choose(true)}>
          {draft.trim() ? "按 ID 追踪" : "追踪所选"}
        </button>
        <button aria-pressed={display.tracking} onClick={() => onChange({ tracking: !display.tracking })}>
          {display.tracking ? "退出点选追踪" : "点选追踪"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <h4>
        追踪列表 <small>{tracked.length} / 8</small>
      </h4>
      {!tracked.length && (
        <p className="traj-note">可先选中原子再点「追踪所选」，或开启点选追踪后直接在图中添加、移除原子。</p>
      )}
      {tracked.map((id, i) => {
        const index = dataset.atoms.findIndex((atom) => atom.serial === id);
        if (index < 0) return null;
        const atom = atomInFrame(dataset, index, frameIndex);
        return (
          <div key={id} className="traj-track">
            <button
              className="traj-link"
              title="定位此原子"
              onClick={() => {
                onSelect([id]);
                onCenter(id);
              }}
            >
              <strong>#{id}</strong> {atom.atomType ? "T" + atom.atomType : ""}{" "}
              {atom.element !== "X" ? atom.element : ""}
              <small>{frame.positions[index].map((v) => v.toFixed(3)).join("  ")}</small>
            </button>
            <button
              aria-label={"跟随原子 " + id}
              aria-pressed={display.followTracked && i === 0}
              onClick={() => {
                onChange({
                  trackedSerials: [id, ...tracked.filter((n) => n !== id)],
                  followTracked: !(display.followTracked && i === 0),
                });
              }}
            >
              {display.followTracked && i === 0 ? "跟随中" : "跟随"}
            </button>
            <button
              aria-label={"移除追踪 " + id}
              onClick={() => onChange({ trackedSerials: tracked.filter((n) => n !== id) })}
            >
              ×
            </button>
          </div>
        );
      })}
      {tracked.length > 0 && dataset.frames.length > 1 && (
        <TrackCurve serial={tracked[0]} dataset={dataset} frameIndex={frameIndex} onFrame={onFrame} />
      )}
      <label>
        显示轨迹线
        <input
          type="checkbox"
          checked={display.showTrails}
          onChange={(e) => onChange({ showTrails: e.target.checked })}
        />
      </label>
      <label>
        轨迹长度
        <select value={display.trailFrames} onChange={(e) => onChange({ trailFrames: Number(e.target.value) })}>
          {[10, 30, 60, 120, 300, 0].map((n) => (
            <option key={n} value={n}>
              {n ? "最近 " + n + " 帧" : "全部帧"}
            </option>
          ))}
        </select>
      </label>
      <label>
        轨迹颜色
        <input
          type="color"
          value={display.trailColor}
          onChange={(e) => onChange({ trailColor: e.target.value })}
        />
      </label>
      <div className="traj-row">
        <button disabled={!tracked.length} onClick={onTracksCSV}>
          坐标 CSV
        </button>
        <button
          disabled={!tracked.length}
          onClick={() => onChange({ trackedSerials: [], followTracked: false, tracking: false })}
        >
          清空追踪
        </button>
      </div>
      <p className="traj-note">
        曲线与导出使用载入坐标（{lengthUnitLabel(dataset)}）。折回晶胞时跨边界断线。关闭折回可查看原坐标。
      </p>
    </>
  );
}

function Labels({ dataset, frameIndex, display, onChange, onTab }: Props) {
  const { elements } = useMemo(() => atomInventory(dataset, frameIndex), [dataset, frameIndex]);
  const unknown = elements.get("X") ?? 0;
  const labels: Record<AtomLabel, string> = {
    off: "关闭",
    serial: "原子 ID",
    identity: "元素 + ID",
    number: "原子序数 Z",
    symbol: "元素符号",
    type: "原子类型",
    index: "索引（从 0）",
  };
  return (
    <>
      <h4>标注内容</h4>
      <div className="traj-options">
        {(Object.keys(labels) as AtomLabel[]).map((key) => (
          <button
            key={key}
            data-label={key}
            aria-pressed={display.labels === key}
            onClick={() => onChange({ labels: key })}
          >
            {labels[key]}
          </button>
        ))}
      </div>
      <label>
        标注范围
        <select
          value={display.labelScope}
          onChange={(e) => onChange({ labelScope: e.target.value as MoleculeDisplaySettings["labelScope"] })}
        >
          <option value="all">可见原子</option>
          <option value="selected">仅选中</option>
          <option value="tracked">仅追踪</option>
        </select>
      </label>
      <Numeric
        label="字号"
        min={9}
        max={24}
        step={1}
        value={display.labelSize}
        change={(labelSize) => onChange({ labelSize: Math.round(labelSize) })}
      />
      <label>
        避免文字重叠
        <input
          type="checkbox"
          checked={display.labelAvoidOverlap}
          onChange={(e) => onChange({ labelAvoidOverlap: e.target.checked })}
        />
      </label>
      {unknown > 0 && (
        <div className="traj-callout">
          {unknown} 个原子尚未指定元素。文件 ID 和力场类型不能推断原子序数，未知的 Z 显示为「?」。
          <button className="traj-link" onClick={() => {
            if (display.coloring === "chain" || display.coloring === "residue") onChange({ coloring:"element" });
            onTab("appearance");
          }}>
            设置类型与元素映射 →
          </button>
        </div>
      )}
      <p className="traj-note">
        标注随视角更新并写入 PNG。复制后只标原胞。追踪中的原子始终保留标签。密集模型优先显示选中和较近的标签，最多
        800 个。
      </p>
    </>
  );
}

interface ColorRow {
  key: string;
  name: string;
  type?: string;
  symbol: string;
  color: string;
  count: number;
}

function colorRows({ dataset, frameIndex, display }: Pick<Props, "dataset" | "frameIndex" | "display">) {
  const rows = new Map<string, ColorRow>();
  const palette = { ...display, customColors: {} };
  const byAtom = display.coloring === "type" || display.coloring === "element";
  for (let i = 0; i < dataset.atoms.length; i++) {
    const atom = atomInFrame(dataset, i, frameIndex);
    const name = atomCategory(atom, display.coloring);
    const type = byAtom ? atom.atomType : undefined;
    // The row stays in type order while typing, even when two types map to the same element.
    const key = type ? "type:" + type : "category:" + name;
    const row = rows.get(key);
    const symbol = atom.element === "X" ? "" : atom.element;
    if (row) {
      row.count++;
      if (row.symbol !== symbol) row.symbol = "";
    } else rows.set(key, { key, name, type, symbol, count: 1, color: atomViewColor(atom, palette) });
  }
  return [...rows.values()].sort((a,b) =>
    (a.type || a.name).localeCompare(b.type || b.name, "zh-CN", { numeric: true }));
}

function TypeField({ type, symbol, mass, mapping, onChange }: {
  type: string;
  symbol: string;
  mass?: number;
  mapping: string;
  onChange: Props["onChange"];
}) {
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState("");
  const label = "类型 " + type;
  const hint = label + (mass !== undefined ? " · 质量 " + mass : "");
  const commit = () => {
    if (draft === undefined) return;
    try {
      const typeMapping = editTypeMapping(mapping, type, draft);
      if (typeMapping !== mapping) onChange({ typeMapping });
      setDraft(undefined);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <div className="traj-type-field" title={hint}>
        <input
          type="text"
          spellCheck={false}
          autoComplete="off"
          aria-label={label + " 元素映射"}
          placeholder={label}
          value={draft ?? symbol}
          aria-invalid={!!error}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => { setDraft(e.currentTarget.value); setError(""); }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
              e.currentTarget.select();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDraft(undefined);
              setError("");
            }
          }}
        />
        {(draft ?? symbol) && <span aria-hidden="true">T{type}</span>}
      </div>
      {error && <div role="alert">{error}</div>}
    </>
  );
}

function Appearance({ dataset, frameIndex, display, selectedSerials, onChange }: Props) {
  const categories = useMemo(() => colorRows({ dataset, frameIndex, display }), [dataset, frameIndex, display]);
  const canMap = categories.some(row => row.type);
  const [shown, setShown] = useState(128);
  return (
    <>
      <label>
        绘制方式
        <select
          value={display.style}
          onChange={(e) => onChange({ style: e.target.value as MoleculeDisplaySettings["style"] })}
        >
          <option value="ball-and-stick">球棍</option>
          <option value="space-filling">空间填充</option>
          <option value="sticks">棍状</option>
          <option value="backbone">Cα 骨架</option>
        </select>
      </label>
      <Numeric
        label="球半径倍数"
        min={0.2}
        max={3}
        step={0.05}
        value={display.atomScale}
        change={(atomScale) => onChange({ atomScale })}
      />
      <label>
        着色依据
        <select
          value={display.coloring}
          onChange={(e) => onChange({ coloring: e.target.value as MoleculeDisplaySettings["coloring"] })}
        >
          <option value="element">元素 / 未知按类型</option>
          <option value="type">原子类型</option>
          <option value="chain">链</option>
          <option value="residue">残基</option>
        </select>
      </label>
      <h4>
        分类配色 <small>当前帧 · {categories.length} 类</small>
      </h4>
      <div className="traj-categories">
        {categories.slice(0, shown).map(({ key, name, type, symbol, color, count }) => (
          <div key={key} className="traj-category">
            <input
              type="color"
              aria-label={(type ? "类型 " + type : name) + "颜色"}
              value={color}
              onChange={(e) =>
                onChange({ categoryColors: { ...display.categoryColors, [name]: e.target.value } })
              }
            />
            {type ? (
              <TypeField
                type={type}
                symbol={symbol}
                mass={dataset.typeMasses?.[type]}
                mapping={display.typeMapping}
                onChange={onChange}
              />
            ) : (
              <span title={name}>{name}</span>
            )}
            <small>{count} 个</small>
            {type && (
              <button
                type="button"
                className="traj-link"
                aria-label={"筛选类型 " + type}
                aria-pressed={display.query === "type:" + type}
                onClick={() =>
                  onChange({ filter: "all", query: display.query === "type:" + type ? "" : "type:" + type })
                }
              >
                {display.query === "type:" + type ? "还原" : "只看"}
              </button>
            )}
          </div>
        ))}
        {categories.length > shown && (
          <button className="traj-link" type="button" onClick={() => setShown(n => n + 128)}>显示更多类型</button>
        )}
      </div>
      {canMap && (
        <p className="traj-map-hint">
          输入元素符号，回车确认，清空还原。
        </p>
      )}
      <label>
        选中原子颜色
        <span className="traj-row">
          <input
            type="color"
            value={display.atomColor}
            aria-label="选中原子颜色"
            onChange={(e) => onChange({ atomColor: e.target.value })}
          />
          <button
            disabled={!selectedSerials.length}
            onClick={() =>
              onChange({
                customColors: {
                  ...display.customColors,
                  ...Object.fromEntries(selectedSerials.map((id) => [id, display.atomColor])),
                },
              })
            }
          >
            应用到选中
          </button>
        </span>
      </label>
      <label>
        背景颜色
        <input
          aria-label="三维背景色"
          type="color"
          value={display.background || "#f8faff"}
          onChange={(e) => onChange({ background: e.target.value })}
        />
      </label>
      <div className="traj-row">
        <button onClick={() => onChange({ background: "" })}>跟随主题</button>
        <button
          onClick={() =>
            onChange({ categoryColors: {}, customColors: {}, atomColor: defaultMoleculeDisplay().atomColor })
          }
        >
          恢复配色
        </button>
      </div>
    </>
  );
}

function BondControls({ dataset, frameIndex, display, geometry, onChange }: Props) {
  const unit = lengthUnitLabel(dataset);
  const { names } = useMemo(() => cutoffChoices(dataset, frameIndex, display.pairCutoffs),
    [dataset, frameIndex, display.pairCutoffs]);
  const options = [...names];
  const [a, setA] = useState(""),
    [b, setB] = useState(""),
    [radius, setRadius] = useState("2");
  const first = names.has(a) ? a : options[0]?.[0],
    second = names.has(b) ? b : (options[1] ?? options[0])?.[0];
  const id = pairKey(first, second);
  const editing = display.pairCutoffs.find((r) => pairKey(r.first, r.second) === id);
  useEffect(() => setRadius(String(editing?.distance ?? 2)), [id, editing?.distance]);
  const remaining = display.pairCutoffs.filter((r) => pairKey(r.first, r.second) !== id);
  const valid =
    radius.trim() !== "" && Number.isFinite(Number(radius)) && Number(radius) >= 0 && Number(radius) <= 1000;
  const mode = !display.showBonds
    ? "off"
    : !display.inferBonds
      ? "file"
      : display.fixedCutoff == null
        ? "auto"
        : "fixed";
  const choices = options.map(([key, name]) => (
    <option key={key} value={key}>
      {name}
    </option>
  ));
  return (
    <>
      <div className="traj-stat">
        <strong>{geometry.edges.length}</strong> 可见键 · 原胞筛选后 {geometry.sourceBonds} 条
      </div>
      <label>
        成键方式
        <select
          aria-label="成键方式"
          value={mode}
          onChange={(e) => {
            const next = e.target.value;
            onChange({
              showBonds: next !== "off",
              inferBonds: next !== "file",
              useTopology: next === "file" || next === "auto",
              fixedCutoff: next === "fixed" ? (display.fixedCutoff ?? display.fallbackCutoff) : null,
            });
          }}
        >
          <option value="auto">自动截断</option>
          <option value="fixed">固定截断距离</option>
          <option value="file">仅文件拓扑</option>
          <option value="off">不画键</option>
        </select>
      </label>
      {display.style === "space-filling" || display.style === "backbone" ? (
        <div className="traj-callout">
          当前样式使用独立显示规则。
          <button className="traj-link" onClick={() => onChange({ style: "ball-and-stick" })}>
            切换球棍
          </button>
        </div>
      ) : null}
      {mode === "auto" && (
        <>
          <Numeric
            label="成键比例"
            min={0.1}
            max={3}
            step={0.05}
            value={display.bondScale}
            change={(bondScale) => onChange({ bondScale })}
          />
          <Numeric
            label="未知类型截断"
            min={0.1}
            max={10}
            step={0.05}
            value={display.fallbackCutoff}
            change={(fallbackCutoff) => onChange({ fallbackCutoff })}
          />
        </>
      )}
      {mode === "fixed" && (
        <Numeric
          label="截断距离"
          min={0.01}
          max={Math.max(10, display.fixedCutoff ?? 0)}
          step={0.01}
          value={display.fixedCutoff ?? 2}
          change={(fixedCutoff) => onChange({ fixedCutoff })}
        />
      )}
      {mode !== "off" && (
        <Numeric
          label="键半径"
          min={0.01}
          max={0.4}
          step={0.005}
          value={display.bondRadius}
          change={(bondRadius) => onChange({ bondRadius })}
        />
      )}
      {(mode === "auto" || mode === "fixed") && (
        <>
          <label>
            保留文件键
            <input
              type="checkbox"
              checked={display.useTopology}
              onChange={(e) => onChange({ useTopology: e.target.checked })}
            />
          </label>
          <h4>
            原子对截断 <small>{unit}</small>
          </h4>
          <div className="traj-pair">
            <select aria-label="原子对 A" value={first} onChange={(e) => setA(e.target.value)}>
              {choices}
            </select>
            <span>–</span>
            <select aria-label="原子对 B" value={second} onChange={(e) => setB(e.target.value)}>
              {choices}
            </select>
          </div>
          <div className="traj-input-row">
            <input
              aria-label="原子对截断"
              type="number"
              min="0"
              max="1000"
              step="any"
              value={radius}
              onChange={(e) => setRadius(e.target.value)}
            />
            <button
              className="traj-cta"
              disabled={!valid || !first || !second || remaining.length >= 128}
              onClick={() =>
                onChange({ pairCutoffs: [...remaining, { first, second, distance: Number(radius) }] })
              }
            >
              {editing ? "更新规则" : "添加规则"}
            </button>
          </div>
          {display.pairCutoffs.map((rule, i) => (
            <div className="traj-rule" key={pairKey(rule.first, rule.second)}>
              <button
                disabled={!names.has(rule.first) || !names.has(rule.second)}
                onClick={() => {
                  setA(rule.first);
                  setB(rule.second);
                  setRadius(String(rule.distance));
                }}
              >
                <span>{names.get(rule.first) ?? speciesLabel(rule.first)} – {names.get(rule.second) ?? speciesLabel(rule.second)}</span>
                <strong>{rule.distance || "不连"}</strong>
              </button>
              <button
                aria-label={"删除规则 " + (i + 1)}
                onClick={() => onChange({ pairCutoffs: display.pairCutoffs.filter((r) => r !== rule) })}
              >
                ×
              </button>
            </div>
          ))}
          <p className="traj-note">
            原子对截断优先于统一距离。填 0 可关闭该对的推断键，不影响保留的文件键。
          </p>
        </>
      )}
      <p className="traj-note">几何连线仅供显示。跨边界键只连接可见的镜像端点。</p>
    </>
  );
}

function PeriodControls({ dataset, frameIndex, display, geometry, onChange }: Props) {
  const [error, setError] = useState("");
  const cell = dataset.frames[frameIndex].cell;
  if (!cell)
    return <p className="traj-callout">当前帧没有晶胞信息，无法进行周期复制。请导入带晶胞参数的结构或轨迹。</p>;
  const periodic = cell.periodic ?? [true, true, true];
  const counts = repeatCounts(display, cell);
  const valid = (nums: Vector3Tuple) =>
    nums.every((n, i) => Number.isInteger(n) && n >= 1 && n <= 10 && (n === 1 || periodic[i])) &&
    nums[0] * nums[1] * nums[2] * geometry.indices.length <= MAX_VISIBLE_ATOMS;
  const change = (repetitions: Vector3Tuple) => {
    if (!valid(repetitions)) {
      setError("每轴 1–10 份，最多同时显示 120,000 个原子。");
      return;
    }
    setError("");
    onChange({ repetitions, selfImage: true, imageDirections: [false, false, false, false, false, false] });
  };
  return (
    <>
      <label>
        显示晶胞线框
        <input
          type="checkbox"
          checked={display.showCell}
          onChange={(e) => onChange({ showCell: e.target.checked })}
        />
      </label>
      <label>
        折回主晶胞
        <input type="checkbox" checked={display.wrap} onChange={(e) => onChange({ wrap: e.target.checked })} />
      </label>
      <h4>
        周期复制 <small>包含原胞</small>
      </h4>
      <div className="traj-repeat">
        {["X", "Y", "Z"].map((axis, i) => (
          <label key={axis}>
            <span>
              <b>{axis}</b> <small>{periodic[i] ? "周期" : "非周期"}</small>
            </span>
            <select
              aria-label={axis + " 方向复制"}
              value={counts[i]}
              disabled={!periodic[i]}
              onChange={(e) => {
                const next: [number, number, number] = [...counts];
                next[i] = Number(e.target.value);
                change(next);
              }}
            >
              {Array.from({ length: Math.max(10, counts[i]) }, (_, j) => (
                <option key={j} value={j + 1}>
                  {j + 1}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="traj-row traj-presets">
        {(
          [
            [1, 1, 1],
            [2, 2, 1],
            [3, 3, 1],
            [2, 2, 2],
          ] as const
        ).map((rep) => (
          <button
            key={rep.join()}
            disabled={!valid(rep)}
            aria-pressed={rep.join() === counts.join()}
            onClick={() => change(rep)}
          >
            {rep.join("×")}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="traj-stat">
        {geometry.shifts.length} 个晶胞 · <strong>{geometry.indices.length * geometry.shifts.length}</strong>{" "}
        个显示原子
      </div>
      <p className="traj-note">
        非周期方向已锁定。倾斜晶胞沿盒子的实际矢量复制，不改变原始坐标和统计。
      </p>
      <h4>
        晶格矢量 <small>{lengthUnitLabel(dataset)}</small>
      </h4>
      {[cell.a, cell.b, cell.c].map((v, i) => (
        <p key={i} className="traj-vector">
          <b>{"XYZ"[i]}</b>
          {v.map((n, j) => (
            <span key={j}>{n.toFixed(3)}</span>
          ))}
        </p>
      ))}
    </>
  );
}

export function MoleculeDisplayControls(props: Props) {
  return (
    <div className="trajectory-controls">
      {props.tab === "track" && <Tracking {...props} />}
      {props.tab === "labels" && <Labels {...props} />}
      {props.tab === "appearance" && <Appearance {...props} />}
      {props.tab === "bonds" && <BondControls {...props} />}
      {props.tab === "period" && <PeriodControls {...props} />}
    </div>
  );
}
