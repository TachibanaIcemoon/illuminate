import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import type { Calculation, Style } from "./document";
import type { LineEvaluation } from "./evaluate";
import { MathText } from "./MathText";

export function Action({
  title,
  icon,
  children,
  onClick,
  disabled,
  pressed,
  className,
}: {
  title: string;
  icon?: React.ComponentProps<typeof Icon>["name"];
  children?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
}

export function NumberField({
  label,
  value,
  set,
  step = "any",
  className = "",
  end,
  invalid,
  min,
  max,
  optional = false,
}: {
  label: string;
  value: number | undefined;
  set: (v: number | undefined) => void;
  step?: number | "any";
  className?: string;
  end?: () => void;
  invalid?: (message: string) => void;
  min?: number;
  max?: number;
  optional?: boolean;
}) {
  const [raw, setRaw] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  function apply() {
    if (raw !== undefined) {
      const parsed = raw.trim() === "" ? undefined : Number(raw);
      if (parsed === undefined && optional && !input.current?.validity.badInput) set(undefined);
      else if (parsed === undefined || !Number.isFinite(parsed) || !input.current?.validity.valid)
        invalid?.(label + " 的数值超出范围或格式有误。");
      else if (parsed !== value) set(parsed);
      setRaw(undefined);
    }
    end?.();
  }
  return (
    <input
      type="number"
      aria-label={label}
      title={label}
      ref={input}
      className={"calc-number " + className}
      value={raw ?? (value === undefined ? "" : Number(value.toPrecision(12)))}
      step={step}
      min={min}
      max={max}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={apply}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape" && raw !== undefined) {
          e.stopPropagation();
          e.preventDefault();
          setRaw(undefined);
        }
      }}
    />
  );
}

export function AngleSwitch({
  value,
  onChange,
}: {
  value: Calculation["angle"];
  onChange: (a: Calculation["angle"]) => void;
}) {
  return (
    <div className="calc-segment" role="group" aria-label="角度制">
      <button type="button" title="弧度" aria-pressed={value === "rad"} onClick={() => onChange("rad")}>
        RAD
      </button>
      <button type="button" title="角度" aria-pressed={value === "deg"} onClick={() => onChange("deg")}>
        DEG
      </button>
    </div>
  );
}

export function Swatch({
  name,
  style,
  set,
}: {
  name: string;
  style: Style;
  set: (s: Partial<Style>) => void;
}) {
  return (
    <div className="calc-swatch" data-dashed={style.dashed}>
      <label style={{ color: style.color }} title={name + "颜色"}>
        <input
          type="color"
          value={style.color}
          aria-label={name + "颜色"}
          onChange={(e) => set({ color: e.target.value })}
        />
      </label>
      <button
        type="button"
        title={name + "线型"}
        aria-label={name + "虚线"}
        aria-pressed={style.dashed}
        onClick={() => set({ dashed: !style.dashed })}
      >
        <svg width="22" height="10" viewBox="0 0 22 10" aria-hidden="true">
          <path
            d="M1 5H21"
            stroke={style.color}
            strokeDasharray={style.dashed ? "5 4" : undefined}
            strokeLinecap="round"
            strokeWidth="2.5"
          />
        </svg>
      </button>
      <button
        type="button"
        aria-label={(style.hidden ? "显示" : "隐藏") + name}
        title={style.hidden ? "显示" : "隐藏"}
        aria-pressed={!style.hidden}
        onClick={() => set({ hidden: !style.hidden })}
      >
        <svg
          viewBox="0 0 22 18"
          width={17}
          height={15}
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="M1 9Q11 -5 21 9Q11 23 1 9Z" />
          <circle cx="11" cy="9" r="2.5" />
          {style.hidden && <path d="M2 1L20 17" />}
        </svg>
      </button>
    </div>
  );
}

export function ExpressionInput({
  row,
  label,
  placeholder,
  onEdit,
  onSubmit,
  onFinish,
  onPasteLines,
  autoFocus = false,
  onOperator,
  onFocus,
}: {
  row: LineEvaluation;
  label: string;
  placeholder?: string;
  onEdit: (s: string) => void;
  onSubmit: () => void;
  onFinish: () => void;
  autoFocus?: boolean;
  onPasteLines: (s: string) => void;
  onOperator?: (key: string) => boolean;
  onFocus?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const show = !!row.parsed && !row.issue;
  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  return (
    <div className="calc-field" data-typeset={show}>
      <input
        type="text"
        ref={input}
        spellCheck={false}
        maxLength={384}
        autoComplete="off"
        autoCapitalize="off"
        className="calc-expression"
        value={row.line.text}
        aria-label={label}
        aria-invalid={!!row.issue}
        placeholder={placeholder ?? "输入算式或函数"}
        onChange={(e) => onEdit(e.target.value)}
        onFocus={onFocus}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text/plain");
          if (/[\t\r\n]/.test(text.trim()) || text.length > 384) {
            e.preventDefault();
            onPasteLines(text);
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            onSubmit();
            return;
          }
          if (!e.altKey && !e.metaKey && !e.ctrlKey && onOperator?.(e.key)) e.preventDefault();
        }}
        onBlur={onFinish}
      />
      {show && (
        <span className="calc-typeset" aria-hidden="true">
          <MathText source={row.line.text} parsed={row.parsed} />
        </span>
      )}
    </div>
  );
}
