import { useEffect, useState, type ReactNode } from "react";
export function Field({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <label className="structure-field">
      <span>{title}</span>
      {children}
    </label>
  );
}
export function NumberInput({
  value,
  onChange,
  step = 0.1,
  min,
  max,
  title,
}: {
  value: number;
  onChange(value: number): void;
  step?: number;
  min?: number;
  max?: number;
  title?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      aria-label={title}
      type="number"
      value={draft}
      step={step}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        if (e.target.value !== "" && Number.isFinite(e.target.valueAsNumber))
          onChange(e.target.valueAsNumber);
        else setDraft(String(value));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}
export function TripleInput({
  value,
  onChange,
  integer = false,
  title = "坐标",
}: {
  value: number[];
  onChange(value: [number, number, number]): void;
  integer?: boolean;
  title?: string;
}) {
  return (
    <div className="structure-triple">
      {value.map((n, i) => (
        <NumberInput
          key={i}
          title={`${title} ${["x", "y", "z"][i]}`}
          value={n}
          step={integer ? 1 : 0.1}
          onChange={(v) =>
            onChange(
              value.map((p, j) => (j === i ? v : p)) as [
                number,
                number,
                number,
              ],
            )
          }
        />
      ))}
    </div>
  );
}
