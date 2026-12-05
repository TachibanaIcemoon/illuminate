import type { CVDefinition } from "../collectiveVariables";

export function CVEditor({ definition, disabled, onChange, onRemove }: {
  definition: CVDefinition;
  disabled: boolean;
  onChange: (next: CVDefinition) => void;
  onRemove: () => void;
}) {
  const updateNumber = (field: "atom1" | "atom2" | "atom3" | "atom4" | "cutoff" | "nn" | "mm" | "d0", value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    onChange({ ...definition, [field]: parsed } as CVDefinition);
  };
  const atomFields = definition.kind === "distance" ? ["atom1", "atom2"] as const
    : definition.kind === "angle" ? ["atom1", "atom2", "atom3"] as const
      : definition.kind === "dihedral" ? ["atom1", "atom2", "atom3", "atom4"] as const
        : ["atom1"] as const;
  return (
    <article className="molecule-analysis__cv-editor">
      <div className="molecule-analysis__cv-title">
        <span>{{ distance: "距离", angle: "角度", dihedral: "二面角", coordination: "配位数" }[definition.kind]}</span>
        <input aria-label="CV 名称" value={definition.name} disabled={disabled} onChange={(event) => onChange({ ...definition, name: event.currentTarget.value })} />
        <button type="button" disabled={disabled} onClick={onRemove} aria-label={`删除 ${definition.name}`}>删除</button>
      </div>
      <div className="molecule-analysis__cv-fields">
        {!(definition.kind === "coordination" && definition.groupA !== undefined) && atomFields.map((field, index) => <label key={field}>{definition.kind === "angle" && index === 1 ? "B（中心）" : definition.kind === "coordination" ? "中心" : `原子 ${index + 1}`}
          <input type="number" step="1" value={definition[field]} disabled={disabled} onChange={(event) => updateNumber(field, event.currentTarget.value)} />
        </label>)}
        {definition.kind === "coordination" && <>
          <label>计算方式<select value={definition.groupA === undefined ? "cutoff" : "rational"} disabled={disabled} onChange={(event) => onChange({ ...definition, groupA: event.currentTarget.value === "rational" ? String(definition.atom1) : undefined, groupB: "", nn: definition.nn ?? 6, mm: definition.mm ?? 12, d0: definition.d0 ?? 0 })}><option value="rational">分组 RATIONAL</option><option value="cutoff">固定截断配位数</option></select></label>
          <label>{definition.groupA === undefined ? "截断距离" : "R₀"}<input type="number" min="0.0001" step="0.1" value={definition.cutoff} disabled={disabled} onChange={(event) => updateNumber("cutoff", event.currentTarget.value)} /></label>
          {definition.groupA === undefined ? <label>元素（可选）<input value={definition.element ?? ""} maxLength={3} disabled={disabled} onChange={(event) => onChange({ ...definition, element: event.currentTarget.value || undefined })} /></label> : <>
            <label>GROUPA<input value={definition.groupA} placeholder="1-10,15 或 all" disabled={disabled} onChange={(event) => onChange({ ...definition, groupA: event.currentTarget.value })} /></label>
            <label>GROUPB<input value={definition.groupB ?? ""} placeholder="留空：GROUPA 内两两" disabled={disabled} onChange={(event) => onChange({ ...definition, groupB: event.currentTarget.value })} /></label>
            {(["nn", "mm", "d0"] as const).map((field) => <label key={field}>{{ nn: "NN", mm: "MM（0 = 2×NN）", d0: "D₀" }[field]}<input type="number" value={definition[field] ?? ({ nn: 6, mm: 12, d0: 0 }[field])} disabled={disabled} onChange={(event) => updateNumber(field, event.currentTarget.value)} /></label>)}
          </>}
        </>}
      </div>
    </article>
  );
}
