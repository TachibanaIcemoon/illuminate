import { useEffect, useRef, useState, useId } from "react";
import { useInlineCalculator, CalculationPad, InlineAnswer, type InlineCalculator } from "./ScalarDesk";
import { Icon } from "../components/Icon";
import { FitControls } from "./FitControls";
import type { MathResult } from "../../shared/calculator/protocol";
import type { CalculationSession } from "./session";
import {
  asParameter,
  deleteFormula,
  display,
  editText,
  pasteLines,
  styled,
  type Calculation,
  type Mode,
  type Parameter,
} from "./document";
import { modelEquations, modelParams, updateParameter } from "./models";
import type { LineEvaluation, Sheet } from "./evaluate";
import { MathText } from "./MathText";
import { parseMath } from "../../shared/calculator/expression";
import { PotentialField } from "./PotentialField";
import { NumberField, AngleSwitch, ExpressionInput, Swatch } from "./Fields";

export interface ControlProps {
  session: CalculationSession;
  doc: Calculation;
  sheet: Sheet;
  result?: MathResult;
  report: (s: string) => void;
  copy: (s: string) => void;
  paste: () => void;
  focusRow?: { number: number };
  openSource?: import("./document").OriginAction;
}
/** One deliberate sweep is one undo item. Nothing starts automatically, and
 * changing the page, hiding the controls or editing a value stops playback. */
function PlaySlider({
  session,
  report,
  name,
  label,
  values,
}: Pick<ControlProps, "session" | "report"> & {
  name: string;
  label: string;
  values: Parameter;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [playing, play] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const { min, max, step, value } = values;
    const steps = Math.floor((max - min) / step + 1e-10);
    const first = value + step > max + step * 1e-9 ? 0 : Math.round((value - min) / step);
    let revision = session.current.revision;
    let frame = 0,
      previous = value,
      running = true;
    const stop = () => {
      running = false;
      play(false);
    };
    const outside = (e: Event) => {
      if (!button.current?.contains(e.target as Node)) stop();
    };
    const key = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        stop();
      } else if (e.target !== button.current) stop();
    };
    const start = performance.now();
    const advance = (now: number) => {
      if (!running) return;
      if (
        session.current.revision !== revision ||
        session.getSnapshot().locked ||
        button.current?.closest("[inert]")
      ) {
        stop();
        return;
      }
      const index = Math.min(steps, first + Math.max(0, Math.floor(((now - start) * steps) / 5000)));
      const next = Number((min + step * index).toPrecision(13));
      if (next !== previous) {
        try {
          session.change((d) => updateParameter(d, name, next), "drag:play:" + name);
          revision = session.current.revision;
          previous = next;
        } catch (error) {
          report((error as Error).message);
          stop();
          return;
        }
      }
      if (index === steps) stop();
      else frame = requestAnimationFrame(advance);
    };
    if (!Number.isFinite(steps) || steps < 1) {
      report("请将步长设在滑块的有效范围内。");
      stop();
      return;
    }
    session.finishGesture();
    frame = requestAnimationFrame(advance);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
      session.finishGesture();
    };
    // Freeze the range and revision at the moment the user presses Play.
  }, [session, playing, name, report]);
  return (
    <button
      ref={button}
      type="button"
      aria-pressed={playing}
      className="calc-play"
      title={playing ? "暂停" : "播放滑块 · 全程 5 秒"}
      aria-label={(playing ? "暂停" : "播放") + label}
      onClick={() => play((v) => !v)}
    >
      <Icon name={playing ? "pause" : "play"} size={13} />
    </button>
  );
}

function ParameterControl({
  session,
  doc,
  report,
  name,
  label,
  unit,
  values,
  probe = false,
}: Pick<ControlProps, "session" | "doc" | "report"> & {
  name: string;
  label: string;
  unit: string;
  values: Parameter;
  probe?: boolean;
}) {
  const id = useId(),
    { min, max, step, value } = values;
  function change(v: number | undefined, drag = false, settings?: Parameter) {
    if (v === undefined) return;
    try {
      session.change(
        (current) =>
          probe && current.probe?.kind === "slope"
            ? { ...current, probe: { ...current.probe, at: v } }
            : updateParameter(current, name, v, settings),
        drag ? "drag:" + name : undefined,
      );
      report("");
    } catch (e) {
      report((e as Error).message);
    }
  }
  const field = (text: string, k: "min" | "max" | "step") => (
    <label>
      {text}
      <NumberField
        label={name + text}
        value={values[k]}
        invalid={report}
        set={(n) => {
          if (n !== undefined) change(value, false, { ...values, [k]: n });
        }}
      />
    </label>
  );
  const controlLabel = label + (unit ? " (" + unit + ")" : "");
  return (
    <div className="calc-param" data-param={name}>
      <div className="calc-param-head">
        {!probe && !doc.ode && (!doc.model || name === "t" || (doc.model === "laplace" && name === "p")) && (
          <PlaySlider name={name} label={label} values={values} session={session} report={report} />
        )}
        <label htmlFor={id}>
          {label}
          {unit && <span> {unit}</span>}
        </label>
        <NumberField label={controlLabel + " 数值"} value={value} invalid={report} set={(n) => change(n)} />
      </div>
      <input
        type="range"
        className="calc-slider"
        id={id}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={controlLabel}
        style={
          {
            "--fill": Math.max(0, Math.min(100, ((value - min) * 100) / (max - min))) + "%",
          } as React.CSSProperties
        }
        onChange={(e) => change(e.target.valueAsNumber, true)}
        onPointerUp={session.finishGesture}
        onPointerCancel={session.finishGesture}
        onBlur={session.finishGesture}
        onKeyUp={session.finishGesture}
      />
      {!probe && (
        <details className="calc-param-range">
          <summary>
            <span>{display(min, 5)}</span>
            <span>步长 {display(step, 5)}</span>
            <span>{display(max, 5)}</span>
          </summary>
          <div className="calc-row">
            {field("最小", "min")}
            {field("步长", "step")}
            {field("最大", "max")}
          </div>
        </details>
      )}
    </div>
  );
}

function DerivativeText({ text }: { text: string }) {
  try {
    const parsed = parseMath(text);
    return <MathText parsed={parsed} source={text} />;
  } catch {
    return <span>{text}</span>;
  }
}
function ProbeControl({ doc, sheet, row, report, session, result }: ControlProps & { row: LineEvaluation }) {
  const p = doc.probe,
    id = row.line.id,
    selected = p?.lineID === id;
  const { x0, x1 } = sheet.view;
  const [lo, hi] = [Math.max(x0, -2), Math.min(x1, 2)];
  const update = (kind: "slope" | "integral") =>
    session.change((d) => ({
      ...d,
      probe:
        selected && p?.kind === kind
          ? undefined
          : kind === "slope"
            ? { kind, lineID: id, at: x0 < 0 && x1 > 0 ? 0 : (x0 + x1) / 2 }
            : { kind, lineID: id, interval: lo < hi ? [lo, hi] : [x0, x1] },
    }));
  return (
    <div className="calc-probe">
      <div className="calc-row">
        <button type="button" aria-pressed={selected && p?.kind === "slope"} onClick={() => update("slope")}>
          切线
        </button>
        <button
          type="button"
          aria-pressed={selected && p?.kind === "integral"}
          onClick={() => update("integral")}
        >
          定积分
        </button>
      </div>
      {selected && p?.kind === "slope" && (
        <>
          <ParameterControl
            name="probe"
            label="切点 a"
            unit=""
            values={{ min: x0, max: x1, step: +((x1 - x0) / 1000).toPrecision(4), value: p.at }}
            probe
            doc={doc}
            session={session}
            report={report}
          />
          {result?.kind === "slope" && (
            <div className="calc-derivative">
              <span>
                f′(a) ≈ <strong>{display(result.slope, 10)}</strong>
              </span>
              <small>
                f′(x) = <DerivativeText text={result.derivative} />
              </small>
            </div>
          )}
        </>
      )}
      {selected && p?.kind === "integral" && (
        <BoundsControl
          title="积分"
          bounds={p.interval}
          report={report}
          set={(interval) => session.change((d) => ({ ...d, probe: { ...p, interval } }))}
        />
      )}
    </div>
  );
}
function BoundsControl({
  title,
  bounds,
  set,
  report,
}: {
  title: string;
  bounds: [number, number];
  set: (b: [number, number]) => void;
  report: (msg: string) => void;
}) {
  return (
    <div className="calc-row calc-bounds">
      {["下限", "上限"].map((word, i) => (
        <label key={word}>
          {title + word}
          <NumberField
            label={title + word}
            value={bounds[i]}
            invalid={report}
            set={(n) => {
              if (n !== undefined) set(i === 0 ? [n, bounds[1]] : [bounds[0], n]);
            }}
          />
        </label>
      ))}
    </div>
  );
}

function Coefficients({ result, session, report, doc, sheet }: ControlProps) {
  // Do not unmount the three fields between committing one coefficient and
  // receiving new roots. Only reuse values for the exact formula we just wrote.
  const [draft, setDraft] = useState<{ id: string; text: string; variable: string; values: number[] }>();
  const visible = sheet.rows
    .filter((r) => r.value === undefined && !r.line.hidden && r.line.text.trim())
    .map((r) => r.line);
  if (visible.length !== 1 || doc.interval) return null;
  const line = visible[0]!;
  const local = draft?.id === line.id && draft.text === line.text ? draft : undefined;
  const coeff = result?.kind === "solve" ? result.polynomial : local?.values;
  const variable = result?.kind === "solve" ? result.variables[0] : local?.variable;
  if (!coeff || !variable) return null;
  return (
    <details className="calc-coeff">
      <summary>按系数修改</summary>
      <div className="calc-note">
        修改后将当前方程写成 a{variable}² + b{variable} + c = 0。
      </div>
      <div className="calc-row">
        {["a", "b", "c"].map((key, i) => (
          <label key={key}>
            {key}
            <NumberField
              label={"方程系数 " + key}
              value={coeff[i]}
              invalid={report}
              set={(n) => {
                if (n === undefined) return;
                const values = coeff.map((v, index) => (index === i ? n : v));
                const [a, b, c] = values;
                const signed = (v: number) => (v < 0 ? " − " + Math.abs(v) : " + " + v);
                const text = a + "*" + variable + "²" + signed(b!) + "*" + variable + signed(c!) + " = 0";
                setDraft({ id: line.id, text, values, variable });
                session.change((d) => editText(d, line.id, text));
              }}
            />
          </label>
        ))}
      </div>
    </details>
  );
}
function FormulaControl(props: ControlProps & { row: LineEvaluation; i: number; pad: InlineCalculator }) {
  const { row, i, session, pad } = props;
  const { line } = row;
  const numeric = row.value !== undefined;
  const title = "第 " + (i + 1) + (numeric ? " 条算式" : " 条曲线");
  return (
    <section className="calc-formula" data-line={line.id} data-hidden={line.hidden}>
      <div className="calc-row">
        {numeric ? (
          <span className="calc-scalar-label">数值</span>
        ) : (
          <Swatch
            name={title}
            style={line}
            set={(patch) => session.change((d) => styled(d, line.id, patch, i))}
          />
        )}
        <span className="calc-caption">{i + 1}</span>
        <button
          className="calc-remove"
          type="button"
          aria-label={"删除" + title}
          onClick={() => session.change((d) => deleteFormula(d, line.id))}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <ExpressionInput
        row={row}
        label={"表达式 " + (i + 1)}
        placeholder="输入函数或算式"
        onFinish={session.finishGesture}
        onFocus={() => {
          pad.lastField.current = line.id;
        }}
        onSubmit={() => pad.submit(row)}
        onOperator={(key) => pad.keypress(row, key, true)}
        onPasteLines={(text) => {
          try {
            session.change((d) => pasteLines(d, line.id, text));
            props.report("");
          } catch (e) {
            props.report((e as Error).message);
          }
        }}
        onEdit={(text) => pad.update(line.id, text)}
      />
      {row.issue && (
        <div role="alert" className="calc-invalid">
          {row.issue}
        </div>
      )}
      <InlineAnswer row={row} pad={pad} copy={props.copy} />
      {row.expression && row.variable === "x" && !row.issue && <ProbeControl {...props} />}
    </section>
  );
}

export function Controls(props: ControlProps) {
  const { session, doc, sheet, report, result } = props;
  const root = useRef<HTMLDivElement>(null);
  const pad = useInlineCalculator(session, doc, sheet, root, report);
  const starter =
    doc.formulas.length === 1 &&
    !doc.formulas[0]!.text.trim() &&
    !doc.model &&
    !doc.observations &&
    !doc.ode &&
    doc.mode === "auto";
  useEffect(() => {
    if (!starter) return;
    const frame = requestAnimationFrame(() =>
      root.current?.querySelector<HTMLInputElement>(".calc-expression")?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [session, starter]);
  const parameter = (key: string, label: string, unit: string, defaults?: Parameter) => (
    <ParameterControl
      key={key}
      name={key}
      label={label}
      unit={unit}
      values={doc.parameters[key] ?? defaults ?? asParameter()}
      doc={doc}
      report={report}
      session={session}
    />
  );
  return (
    <div className="calc-controls" ref={root}>
      {doc.ode && (
        <section className="calc-ode">
          <label>
            dy/dx =
            <input
              type="text"
              spellCheck={false}
              className="calc-expression"
              aria-label="微分方程右端"
              maxLength={384}
              value={doc.ode.rhs}
              onChange={(e) => {
                const rhs = e.target.value;
                session.change((d) => ({ ...d, ode: { ...d.ode!, rhs } }), "ode:rhs");
              }}
              onBlur={session.finishGesture}
            />
          </label>
          <div className="calc-grid">
            {(
              [
                ["start", "起点 x₀"],
                ["initial", "初值 y₀"],
                ["end", "终点"],
                ["step", "最大步长"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <NumberField
                  label={label}
                  value={doc.ode![key]}
                  invalid={report}
                  set={(n) => {
                    if (n !== undefined)
                      session.change((d) => ({ ...d, ode: { ...d.ode!, [key]: n }, viewport: undefined }));
                  }}
                />
              </label>
            ))}
          </div>
          <label>
            相对容差
            <select
              aria-label="相对容差"
              value={doc.ode.tolerance}
              onChange={(e) => {
                const tolerance = Number(e.target.value);
                session.change((d) => ({ ...d, ode: { ...d.ode!, tolerance } }));
              }}
            >
              {[...new Set([1e-4, 1e-6, 1e-7, 1e-8, 1e-10, doc.ode.tolerance])].map((n) => (
                <option key={n} value={n}>
                  {n.toExponential(0)}
                </option>
              ))}
            </select>
          </label>
          <div className="calc-note">
            使用 x、y 表示自变量和因变量。用 DOP853 求解，用 RK45 交叉复算。两者之差仅作参考。
          </div>
          {result?.kind === "ode" && (
            <div className="calc-note">
              输出 {result.points.length} 点 · 共计算右端 {result.evaluations} 次
            </div>
          )}
        </section>
      )}
      {doc.model && doc.model !== "calibration" && (
        <>
          <section className="calc-model-intro">
            <div className="calc-formula-text">{modelEquations[doc.model]}</div>
            <div className="calc-formula-sub">{sheet.model.formula}</div>
            <div className="calc-note">{sheet.model.conditions}</div>
            {doc.model === "laplace" && <PotentialField doc={doc} session={session} />}
            {sheet.model.curves.map((c, i) => (
              <div className="calc-row" key={c.id}>
                <Swatch name={c.label} style={c} set={(p) => session.change((d) => styled(d, c.id, p, i))} />
                <span className="calc-caption">{c.label}</span>
              </div>
            ))}
          </section>
          <section>
            {modelParams[doc.model].map((def) => parameter(def.key, def.label, def.unit, def.defaultValue))}
          </section>
        </>
      )}
      {doc.formulas.length > 0 && (
        <div className="calc-row calc-modes">
          <select
            aria-label="计算方式"
            value={doc.mode}
            onChange={(e) => {
              const mode = e.target.value as Mode;
              session.change((d) => ({
                ...d,
                mode,
                interval: undefined,
                probe: undefined,
                viewport: undefined,
              }));
            }}
          >
            <option value="auto">自动识别</option>
            <option value="plot">绘图</option>
            <option value="solve">方程求解</option>
          </select>
          <AngleSwitch value={doc.angle} onChange={(angle) => session.change((d) => ({ ...d, angle }))} />
          <button
            type="button"
            className="calc-key-toggle"
            title="科学键盘"
            aria-label="科学键盘"
            aria-pressed={pad.keyboard}
            onClick={() => pad.setKeyboard((v) => !v)}
          >
            <Icon name="keyboard" size={17} />
          </button>
        </div>
      )}
      {sheet.rows.map((row, i) => (
        <FormulaControl {...props} row={row} key={row.line.id} i={i} pad={pad} />
      ))}
      {sheet.parameterNames.length > 0 && (
        <section>{sheet.parameterNames.map((k) => parameter(k, k, ""))}</section>
      )}
      {sheet.solving && (
        <section>
          {sheet.request?.task.operation === "solve" && sheet.request.task.variables.length === 1 && (
            <>
              <label className="calc-checkbox">
                <input
                  type="checkbox"
                  checked={!!doc.interval}
                  onChange={(e) => {
                    const enabled = e.target.checked;
                    session.change((d) => ({
                      ...d,
                      viewport: undefined,
                      interval: enabled ? [sheet.view.x0, sheet.view.x1] : undefined,
                    }));
                  }}
                />
                区间数值求根
              </label>
              {doc.interval && (
                <BoundsControl
                  title="求根"
                  bounds={doc.interval}
                  report={report}
                  set={(interval) => session.change((d) => ({ ...d, interval, viewport: undefined }))}
                />
              )}
            </>
          )}
          <Coefficients {...props} />
          {result?.kind === "solve" && (
            <details className="calc-check">
              <summary>代回验算</summary>
              {(result.discriminant !== undefined || result.discriminantText) && (
                <div>判别式 Δ = {result.discriminantText ?? display(result.discriminant)}</div>
              )}
              {result.roots.map((r, i) => (
                <div key={i}>
                  根 {i + 1} · 残差 {display(r.residual, 5)}
                  {r.scaledResidual !== undefined && r.residual !== 0 && (
                    <span title="绝对残差除以各多项式项的绝对值之和">
                      {" "}
                      · 归一化 {display(r.scaledResidual, 5)}
                    </span>
                  )}
                </div>
              ))}
              {result.residual !== undefined && <div>最大绝对残差 {display(result.residual, 5)}</div>}
              {!result.roots.length && result.residual === undefined && <div>{sheet.facts[0]?.value}</div>}
            </details>
          )}
        </section>
      )}
      {(doc.observations || doc.model === "calibration") && <FitControls {...props} />}
      {!doc.ode && (
        <button type="button" className="calc-add" onClick={pad.append} disabled={doc.formulas.length >= 12}>
          <Icon name="plus" size={15} />
          添加表达式
        </button>
      )}
      {starter && !pad.keyboard && (
        <div className="calc-starters">
          <small>试试这些函数</small>
          {["sin(x)", "x² − 3", "a cos(x) + b"].map((text) => (
            <button key={text} type="button" onClick={() => pad.update(doc.formulas[0]!.id, text)}>
              {text}
            </button>
          ))}
        </div>
      )}
      {!doc.ode && <CalculationPad doc={doc} sheet={sheet} pad={pad} />}
    </div>
  );
}
